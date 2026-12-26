const assert = require('node:assert/strict');
const test = require('node:test');

const session = require('../../site/data/adult_january_may_2027.json');
const { handler, _test } = require('../../netlify/functions/send-adult-classes-reminder');

const post = (body) => handler({ httpMethod: 'POST', body: JSON.stringify(body) });

function mockFetch(t, response) {
  process.env.RESEND_API_KEY = 'test-key';
  return t.mock.method(global, 'fetch', async () => response);
}

test('lists every class exactly once, with its enrollment link', () => {
  const { text, html } = _test.buildMessage();
  const listed = _test.classGroups().flatMap((group) => group.classes);
  assert.equal(listed.length, session.classes.length);
  session.classes.forEach((item) => assert.ok(html.includes(`#${item.anchor}"`), item.anchor));
  assert.match(text, /- Beginner: Thursdays, 6:30 PM-8:00 PM, Kearny Mesa, starts January 14/);
  assert.match(text, /- Beginner: Saturdays, 10:00 AM-11:30 AM, Kearny Mesa, starts January 16/);
  assert.doesNotMatch(text + html, /undefined|NaN|Invalid Date/);
});

test('sends one email and blind-copies the school', async (t) => {
  const fetchMock = mockFetch(t, { ok: true, status: 200, text: async () => '' });
  assert.equal((await post({ email: ' Person@Example.com ' })).statusCode, 200);
  assert.equal(fetchMock.mock.callCount(), 1);
  const payload = JSON.parse(fetchMock.mock.calls[0].arguments[1].body);
  assert.equal(payload.to, 'person@example.com');
  assert.equal(payload.bcc, 'andrea.zonca@gmail.com');
  assert.equal(payload.reply_to, 'info@italianschoolsd.com');
});

test('does not send for invalid addresses or honeypot submissions', async (t) => {
  const fetchMock = mockFetch(t, { ok: true });
  assert.equal((await post({ email: 'bad' })).statusCode, 400);
  assert.equal((await post(null)).statusCode, 400);
  assert.equal((await post({ email: 'bot@example.com', website: 'https://spam.example' })).statusCode, 200);
  assert.equal(fetchMock.mock.callCount(), 0);
});

test('reports a failed delivery', async (t) => {
  t.mock.method(console, 'error', () => {});
  mockFetch(t, { ok: false, status: 500, text: async () => 'error' });
  assert.equal((await post({ email: 'person@example.com' })).statusCode, 502);
});
