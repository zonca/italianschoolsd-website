const assert = require('node:assert/strict');
const crypto = require('node:crypto');
const test = require('node:test');

const webhook = require('../../netlify/lib/checkout/stripe-webhook');

function signedHeader(payload, secret, timestamp = Math.floor(Date.now() / 1000)) {
  const signature = crypto
    .createHmac('sha256', secret)
    .update(`${timestamp}.${payload}`)
    .digest('hex');
  return `t=${timestamp},v1=${signature}`;
}

test('verifyStripeSignature accepts a valid signed payload', () => {
  const payload = JSON.stringify({ id: 'evt_test' });
  assert.doesNotThrow(() => {
    webhook.verifyStripeSignature(payload, signedHeader(payload, 'whsec_test'), 'whsec_test');
  });
});

test('month-end subscription stops at the sixth billing boundary without rolling into July', async() => {
  const originalFetch = global.fetch;
  const calls = [];
  global.fetch = async(url, options) => {
    calls.push({ url, options });
    return { ok: true, json: async() => ({ id: 'sub_month_end' }) };
  };
  try {
    await webhook.handleEvent({ type: 'checkout.session.completed', data: { object: {
      id: 'cs_month_end', mode: 'subscription', subscription: 'sub_month_end',
      created: Date.parse('2027-01-31T20:00:00Z') / 1000,
      metadata: { payment_type: 'monthly', installments_total: '5' },
    } } });
  } finally {
    global.fetch = originalFetch;
  }
  assert.equal(calls.length, 1);
  assert.equal(new Date(Number(calls[0].options.body.get('cancel_at')) * 1000).toISOString(),
    '2027-06-30T20:00:00.000Z');
});

test('verifyStripeSignature rejects invalid and expired signatures', () => {
  const payload = JSON.stringify({ id: 'evt_test' });
  assert.throws(
    () => webhook.verifyStripeSignature(payload, signedHeader(payload, 'wrong'), 'whsec_test'),
    /Invalid Stripe webhook signature/
  );
  assert.throws(
    () => webhook.verifyStripeSignature(payload, signedHeader(payload, 'whsec_test', 1), 'whsec_test'),
    /Expired Stripe webhook signature/
  );
});

test('handleEvent updates monthly subscription cancel_at for five months later', async() => {
  const calls = [];
  const originalFetch = global.fetch;
  process.env.STRIPE_SECRET_KEY = 'sk_test_unit';
  global.fetch = async(url, options) => {
    calls.push({ url, options });
    return {
      ok: true,
      async json() {
        return { id: 'sub_test' };
      },
    };
  };

  try {
    await webhook.handleEvent({
      type: 'checkout.session.completed',
      data: {
        object: {
          id: 'cs_test',
          mode: 'subscription',
          subscription: 'sub_test',
          created: 1782766000,
          metadata: { payment_type: 'monthly' },
        },
      },
    });
  } finally {
    global.fetch = originalFetch;
    delete process.env.STRIPE_SECRET_KEY;
  }

  assert.equal(calls.length, 1);
  assert.equal(calls[0].url, 'https://api.stripe.com/v1/subscriptions/sub_test');
  const body = calls[0].options.body;
  assert.equal(body.get('metadata[installments_total]'), '5');
  assert.equal(body.get('metadata[cancel_after_months]'), '5');
  assert.match(body.get('cancel_at'), /^[0-9]+$/);
});

test('handleEvent honors a four-payment subscription', async() => {
  const calls = [];
  const originalFetch = global.fetch;
  process.env.STRIPE_SECRET_KEY = 'sk_test_unit';
  global.fetch = async(url, options) => {
    calls.push({ url, options });
    return {
      ok: true,
      async json() {
        return { id: 'sub_world_languages' };
      },
    };
  };

  try {
    await webhook.handleEvent({
      type: 'checkout.session.completed',
      data: {
        object: {
          id: 'cs_world_languages',
          mode: 'subscription',
          subscription: 'sub_world_languages',
          created: 1782766000,
          metadata: { payment_type: 'monthly', installments_total: '4' },
        },
      },
    });
  } finally {
    global.fetch = originalFetch;
    delete process.env.STRIPE_SECRET_KEY;
  }

  assert.equal(calls.length, 1);
  const body = calls[0].options.body;
  assert.equal(body.get('metadata[installments_total]'), '4');
  assert.equal(body.get('metadata[cancel_after_months]'), '4');
  assert.equal(body.get('cancel_at'), String(webhook.addMonths(1782766000, 4)));
});

test('handleEvent rejects completed monthly sessions without subscription id', async() => {
  await assert.rejects(
    webhook.handleEvent({
      type: 'checkout.session.completed',
      data: {
        object: {
          id: 'cs_missing_subscription',
          mode: 'subscription',
          created: 1782766000,
          metadata: { payment_type: 'monthly' },
        },
      },
    }),
    /has no subscription/
  );
});
