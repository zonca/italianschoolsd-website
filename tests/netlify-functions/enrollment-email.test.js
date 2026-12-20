const assert = require('node:assert/strict');
const test = require('node:test');
const { sendConfirmation, shouldConfirm } = require('../../netlify/lib/checkout/enrollment-email');

test('scheduled enrollment confirmation has a unique subject per checkout and sends once on retry', async (t) => {
  const sent = new Map();
  const store = {
    get: async (key) => sent.get(key),
    set: async (key, id) => sent.set(key, id),
  };
  const previousKey = process.env.RESEND_API_KEY;
  process.env.RESEND_API_KEY = 'test-only';
  t.after(() => {
    if (previousKey === undefined) delete process.env.RESEND_API_KEY;
    else process.env.RESEND_API_KEY = previousKey;
  });
  const fetch = t.mock.method(globalThis, 'fetch', async (url, options) => {
    assert.equal(url, 'https://api.resend.com/emails');
    const message = JSON.parse(options.body);
    assert.equal(message.from, 'Italian school of San Diego <italianschoolsd@sandiegodata.science>');
    assert.equal(message.to, 'student@example.com');
    assert.equal(message.reply_to, 'info@italianschoolsd.com');
    assert.deepEqual(message.cc, ['andrea@italianschoolsd.com']);
    assert.equal(message.bcc, undefined);
    assert.equal(message.text, [
      'Hello,',
      '',
      'Your enrollment is confirmed for Italian Class - Advanced Monday (Kearny Mesa, Daniela).',
      '',
      'We saved your card. Stripe is scheduled to automatically charge $138.38 on January 2, 2027 (Pacific Time). Your enrollment is complete and there’s nothing else you need to do.',
      '',
      'One week before your class starts, we’ll email you to confirm the class and share the class details and full calendar.',
      '',
      'If we need to cancel your class, we’ll offer you an alternative class or a full refund.',
      '',
      'If you have any questions, please reply to this email.',
      '',
      'Italian school of San Diego LLC',
      'italianschoolsd.com',
    ].join('\n'));
    return Response.json({ id: 'test-message' });
  });
  const session = { id: 'cs_test_test', customer_details: { email: 'student@example.com' },
    metadata: { enrollment_name: 'Italian Class - Advanced Monday (Kearny Mesa, Daniela)' } };
  const invoice = { amount_due: 13838, automatically_finalizes_at: 1798876800 };
  await sendConfirmation(session, invoice, store);
  await sendConfirmation(session, invoice, store);
  assert.equal(fetch.mock.callCount(), 1);

  await sendConfirmation({ ...session, id: 'cs_test_second' }, invoice, store);
  assert.deepEqual(fetch.mock.calls.map(({ arguments: [, options] }) => ({
    key: options.headers['Idempotency-Key'],
    subject: JSON.parse(options.body).subject,
  })), [
    {
      key: 'confirmation/cs_test_test',
      subject: 'January enrollment confirmed for Italian Class - Advanced Monday (Kearny Mesa, Daniela) (ref. 997F321706ABA10A)',
    },
    {
      key: 'confirmation/cs_test_second',
      subject: 'January enrollment confirmed for Italian Class - Advanced Monday (Kearny Mesa, Daniela) (ref. DD957EB83794DAB3)',
    },
  ]);
});


test('the live January email is enabled for new checkouts and skips older, sandbox, and other billing dates', () => {
  const event = { type: 'checkout.session.completed', livemode: true,
    created: Date.parse('2026-12-19T16:34:28Z') / 1000,
    data: { object: { metadata: { charge_not_before: '1798876800' } } } };
  assert.equal(shouldConfirm(event), true);
  assert.equal(shouldConfirm(event, 'false'), false);
  assert.equal(shouldConfirm({ ...event, created: event.created - 1 }), false);
  assert.equal(shouldConfirm({ ...event, livemode: false }), false);
  assert.equal(shouldConfirm({ ...event, livemode: false }, 'true'), true);
  assert.equal(shouldConfirm({ ...event, type: 'invoice.paid' }), false);
  event.data.object.metadata.charge_not_before = '1798880400';
  assert.equal(shouldConfirm(event), false);
});
