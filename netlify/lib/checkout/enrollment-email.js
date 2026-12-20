const { createHash } = require('node:crypto');
const { chargeNotBefore } = require('../../../site/data/adult_january_may_2027.json');

// Earlier enrollments received a separate confirmation on December 19.
const confirmationStart = Date.parse('2026-12-19T16:34:28Z') / 1000;
const januaryCharge = Date.parse(chargeNotBefore) / 1000;

function shouldConfirm(event, setting) {
  if (event.type !== 'checkout.session.completed' || setting === 'false') return false;
  if (Number(event.data.object.metadata?.charge_not_before) !== januaryCharge) return false;
  return event.livemode ? event.created >= confirmationStart : setting === 'true';
}

const date = new Intl.DateTimeFormat('en-US', { timeZone: 'America/Los_Angeles', dateStyle: 'long' });
const dollars = new Intl.NumberFormat('en-US', { style: 'currency', currency: 'USD' });

function buildConfirmation({ email, className, amount, chargeAt, sessionId }) {
  const reference = createHash('sha256').update(sessionId).digest('hex').slice(0, 16).toUpperCase();
  return {
    from: 'Italian school of San Diego <italianschoolsd@sandiegodata.science>',
    to: email,
    cc: ['andrea@italianschoolsd.com'],
    reply_to: 'info@italianschoolsd.com',
    subject: `January enrollment confirmed for ${className} (ref. ${reference})`,
    text: [
      'Hello,',
      '',
      `Your enrollment is confirmed for ${className}.`,
      '',
      `We saved your card. Stripe is scheduled to automatically charge ${dollars.format(amount / 100)} on ${date.format(chargeAt * 1000)} (Pacific Time). Your enrollment is complete and there’s nothing else you need to do.`,
      '',
      'One week before your class starts, we’ll email you to confirm the class and share the class details and full calendar.',
      '',
      'If we need to cancel your class, we’ll offer you an alternative class or a full refund.',
      '',
      'If you have any questions, please reply to this email.',
      '',
      'Italian school of San Diego LLC',
      'italianschoolsd.com',
    ].join('\n'),
  };
}

async function sendConfirmation(session, invoice, store) {
  const email = session.customer_details?.email || session.customer_email;
  if (!email || !session.metadata.enrollment_name) throw new Error('Enrollment confirmation is missing the recipient or class');
  const key = `confirmation/${session.id}`;
  if (await store.get(key)) return;
  if (!process.env.RESEND_API_KEY) throw new Error('RESEND_API_KEY is not configured');
  const message = buildConfirmation({ email, className: session.metadata.enrollment_name,
    amount: invoice.amount_due, chargeAt: invoice.automatically_finalizes_at, sessionId: session.id });
  const response = await fetch('https://api.resend.com/emails', {
    method: 'POST',
    headers: {
      Authorization: `Bearer ${process.env.RESEND_API_KEY}`,
      'Content-Type': 'application/json',
      'Idempotency-Key': key,
    },
    body: JSON.stringify(message),
  });
  if (!response.ok) throw new Error(`Enrollment confirmation email failed with status ${response.status}`);
  const { id } = await response.json();
  if (!id) throw new Error('Enrollment confirmation email did not return an ID');
  await store.set(key, id);
}

module.exports = { buildConfirmation, sendConfirmation, shouldConfirm };
