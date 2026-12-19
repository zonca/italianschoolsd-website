const assert = require('node:assert/strict');
const test = require('node:test');
const { sendConfirmation } = require('../../netlify/lib/checkout/enrollment-email');

test('scheduled enrollment confirmation contains the real first invoice amount and sends once on retry', async (t) => {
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
    assert.equal(options.headers['Idempotency-Key'], 'confirmation/cs_test_test');
    const message = JSON.parse(options.body);
    assert.equal(message.from, 'Italian school of San Diego <italianschoolsd@sandiegodata.science>');
    assert.equal(message.to, 'student@example.com');
    assert.equal(message.reply_to, 'info@italianschoolsd.com');
    assert.equal(message.cc, undefined);
    assert.equal(message.bcc, undefined);
    assert.match(message.text, /Advanced Monday/);
    assert.match(message.text, /automatically charge \$138\.38 on January 2, 2027 \(Pacific Time\)/);
    return Response.json({ id: 'test-message' });
  });
  const session = { id: 'cs_test_test', customer_details: { email: 'student@example.com' },
    metadata: { enrollment_name: 'Italian Class - Advanced Monday (Kearny Mesa, Daniela)' } };
  const invoice = { amount_due: 13838, automatically_finalizes_at: 1798876800 };
  await sendConfirmation(session, invoice, store);
  await sendConfirmation(session, invoice, store);
  assert.equal(fetch.mock.callCount(), 1);
});
