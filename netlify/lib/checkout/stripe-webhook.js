const crypto = require('crypto');
const { schedulePayments } = require('./deferred-billing');
const { addMonths } = require('./billing-dates');
const { stripeRequest } = require('./stripe-request');

const TOLERANCE_SECONDS = 300;

function installmentCount(value) {
  const count = Number.parseInt(value || '5', 10);
  return Number.isInteger(count) && count > 0 && count <= 24 ? count : 5;
}

function verifyStripeSignature(payload, signatureHeader, secret) {
  if (!signatureHeader) {
    throw new Error('Missing Stripe-Signature header');
  }

  const values = Object.fromEntries(
    signatureHeader.split(',').map((part) => {
      const [key, value] = part.split('=');
      return [key, value];
    })
  );
  const timestamp = Number(values.t);
  const signature = values.v1;

  if (!timestamp || !signature) {
    throw new Error('Invalid Stripe-Signature header');
  }
  if (Math.abs(Math.floor(Date.now() / 1000) - timestamp) > TOLERANCE_SECONDS) {
    throw new Error('Expired Stripe webhook signature');
  }

  const expected = crypto
    .createHmac('sha256', secret)
    .update(`${timestamp}.${payload}`, 'utf8')
    .digest('hex');
  const expectedBuffer = Buffer.from(expected, 'hex');
  const actualBuffer = Buffer.from(signature, 'hex');
  if (expectedBuffer.length !== actualBuffer.length || !crypto.timingSafeEqual(expectedBuffer, actualBuffer)) {
    throw new Error('Invalid Stripe webhook signature');
  }
}

async function handleEvent(event, claim, confirm) {
  if (event.type === 'checkout.session.completed') {
    const session = event.data.object;
    const firstScheduled = await schedulePayments(session, stripeRequest, undefined, claim);
    if (firstScheduled && confirm) await confirm(session, firstScheduled);
    if (session.mode === 'subscription' && session.metadata?.payment_type === 'monthly' && !session.subscription) {
      throw new Error(`Completed monthly Checkout Session has no subscription: ${session.id}`);
    }
    if (session.mode === 'subscription' && session.metadata?.payment_type === 'monthly') {
      const installments = installmentCount(session.metadata.installments_total);
      const cancelAt = addMonths(session.created, installments);
      const params = new URLSearchParams();
      params.append('cancel_at', String(cancelAt));
      params.append('metadata[installments_total]', String(installments));
      params.append('metadata[cancel_after_months]', String(installments));
      await stripeRequest(`/subscriptions/${session.subscription}`, params);
    }
  }
}

module.exports = { addMonths, handleEvent, installmentCount, verifyStripeSignature };
