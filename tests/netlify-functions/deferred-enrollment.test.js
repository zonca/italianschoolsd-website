const assert = require('node:assert/strict');
const test = require('node:test');
const { claimEnrollment } = require('../../netlify/lib/checkout/deferred-enrollment');
const { schedulePayments } = require('../../netlify/lib/checkout/deferred-billing');
const { _test: { confirmation } } = require('../../netlify/functions/enrollment-confirmation');

const starts = Date.parse('2027-01-02T00:00:00-08:00') / 1000;

function enrollment(id, email = 'student@example.com') {
  return {
    id: `cs_test_${id}`,
    customer: `cus_${id}`,
    customer_details: { email },
    setup_intent: `seti_${id}`,
    status: 'complete',
    mode: 'setup',
    livemode: false,
    metadata: {
      class_id: 'spring-2027-mon-adv',
      deferred_billing: 'true',
      payment_type: 'full',
      scheduled_amount: '55500',
      charge_not_before: String(starts),
      installments_total: '1',
    },
  };
}

function memoryStore() {
  const values = new Map();
  return {
    get: async (key) => values.get(key) ?? null,
    async set(key, value, options) {
      assert.deepEqual(options, { onlyIfNew: true });
      if (values.has(key)) return { modified: false };
      values.set(key, value);
      return { modified: true };
    },
  };
}

test('two concurrent completed checkouts for the same email and class have just one billable session', async () => {
  const store = memoryStore();
  const a = enrollment('a');
  const b = enrollment('b', ' STUDENT@example.com ');
  const request = async (path) => {
    assert.match(path, /^\/checkout\/sessions\?/);
    return { data: [], has_more: false };
  };
  const claims = await Promise.all([a, b].map((session) => claimEnrollment(session, request, store)));
  assert.equal(claims.filter(Boolean).length, 1);
  const winner = claims[0] ? a : b;
  const other = claims[0] ? b : a;
  assert.equal(await claimEnrollment(winner, request, store), true);
  assert.equal(await claimEnrollment(other, request, store), false);
  other.metadata.class_id = 'spring-2027-mon-int-adv';
  assert.equal(await claimEnrollment(other, request, store), true);
});

test('an earlier Stripe enrollment blocks a new invoice even if the repeat uses a different payment plan', async () => {
  const first = enrollment('first', 'Student@example.com');
  const disabled = enrollment('olderDuplicate');
  const second = enrollment('second');
  second.metadata.payment_type = 'monthly';
  second.metadata.installments_total = '5';
  const request = async (path, _params, options) => {
    assert.equal(options.method, 'GET');
    const url = new URL(path, 'https://stripe.test');
    if (url.pathname === '/setup_intents/seti_second') {
      return { status: 'succeeded', customer: second.customer, payment_method: 'pm_second' };
    }
    if (url.pathname === '/checkout/sessions') {
      assert.equal(url.searchParams.get('status'), 'complete');
      return url.searchParams.get('starting_after')
        ? { data: [first], has_more: false } : { data: [disabled], has_more: true };
    }
    assert.equal(url.pathname, '/invoices');
    const previous = url.searchParams.get('customer') === first.customer ? first : disabled;
    return { data: [{ status: previous === first ? 'draft' : 'uncollectible',
      metadata: { checkout_session_id: previous.id } }], has_more: false };
  };
  const store = memoryStore();
  await schedulePayments(second, request, starts - 1, (session, fetchStripe) => claimEnrollment(session, fetchStripe, store));
  assert.equal(await claimEnrollment(first, request, store), true);
  assert.equal(await claimEnrollment(second, request, store), false);
});

test('confirmation shows the amount and date only after Stripe has scheduled the invoice', async () => {
  const session = enrollment('saved');
  const invoice = { id: 'in_saved', status: 'draft', auto_advance: true, automatically_finalizes_at: starts,
    amount_due: 55500, metadata: { checkout_session_id: session.id, installment_number: '1' } };
  const request = async (path) => path.includes('/checkout/sessions/')
    ? session : { data: [invoice], has_more: false };
  const store = memoryStore();
  const waiting = await confirmation('cs_test_saved', false, async (path) => path.includes('/checkout/sessions/')
    ? session : { data: [], has_more: false }, () => store);
  assert.match(waiting.body, /Card saved/);
  assert.match(waiting.body, /Refresh enrollment status/);
  const confirmed = await confirmation(session.id, false, request, () => store);
  assert.equal(confirmed.headers['Cache-Control'], 'no-store');
  assert.match(confirmed.body, /Enrollment confirmed/);
  assert.match(confirmed.body, /\$555\.00.*January 2, 2027/);
  assert.doesNotMatch(confirmed.body, /student@example\.com/);

  invoice.auto_advance = false;
  const paused = await confirmation(session.id, true, request, () => store);
  assert.doesNotMatch(paused.body, /Enrollment confirmed/);
  assert.doesNotMatch(paused.body, /http-equiv="refresh"/);
});

test('repeat checkout confirmation gives the student a way to change their enrollment', async () => {
  const store = memoryStore();
  const first = enrollment('original');
  const second = enrollment('repeat');
  await claimEnrollment(first, async () => ({ data: [], has_more: false }), store);
  const repeat = await confirmation(second.id, false, async (path) => path.includes('/checkout/sessions/')
    ? second : { data: [], has_more: false }, () => store);
  assert.match(repeat.body, /Enrollment already started/);
  assert.match(repeat.body, /add another student/);
  assert.doesNotMatch(repeat.body, /http-equiv="refresh"/);
});

test('confirmation rejects an incomplete or invalid checkout', async () => {
  const incomplete = await confirmation('cs_test_open', false, async () => ({ status: 'open' }));
  assert.equal(incomplete.statusCode, 409);
  const invalid = await confirmation('invalid', false, () => assert.fail('Invalid IDs must not reach Stripe'));
  assert.equal(invalid.statusCode, 400);
});
