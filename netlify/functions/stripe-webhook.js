const crypto = require('crypto');
const { sendErrorAlert } = require('../lib/checkout/alerts');
const { schedulePayments } = require('../lib/checkout/deferred-billing');
const { addMonths } = require('../lib/checkout/billing-dates');
const { connectLambda } = require('@netlify/blobs');
const { claimEnrollment } = require('../lib/checkout/deferred-enrollment');
const { stripeRequest } = require('../lib/checkout/stripe-request');

const TOLERANCE_SECONDS = 300;

function installmentCount(value) {
  const count = Number.parseInt(value || '5', 10);
  return Number.isInteger(count) && count > 0 && count <= 24 ? count : 5;
}

function rawBody(event) {
  return event.isBase64Encoded
    ? Buffer.from(event.body || '', 'base64').toString('utf8')
    : (event.body || '');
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

async function handleEvent(event, claim = claimEnrollment) {
  if (event.type === 'checkout.session.completed') {
    const session = event.data.object;
    await schedulePayments(session, stripeRequest, undefined, claim);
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

exports.handler = async function handler(event) {
  try {
    if (event.httpMethod !== 'POST') {
      return { statusCode: 405, body: 'Method not allowed' };
    }
    if (!process.env.STRIPE_WEBHOOK_SECRET) {
      throw new Error('STRIPE_WEBHOOK_SECRET is not configured');
    }
    if (!process.env.STRIPE_SECRET_KEY) {
      throw new Error('STRIPE_SECRET_KEY is not configured');
    }

    const payload = rawBody(event);
    verifyStripeSignature(payload, event.headers['stripe-signature'], process.env.STRIPE_WEBHOOK_SECRET);
    if (event.blobs) connectLambda(event);
    await handleEvent(JSON.parse(payload));

    return { statusCode: 200, body: JSON.stringify({ received: true }) };
  } catch (error) {
    console.error(error);
    await sendErrorAlert('Italian School Stripe webhook error', {
      message: error.message,
      stack: error.stack,
      requestId: event.headers['x-nf-request-id'],
    });
    return { statusCode: 400, body: 'Webhook error' };
  }
};

exports._test = {
  addMonths,
  handleEvent,
  installmentCount,
  verifyStripeSignature,
};
