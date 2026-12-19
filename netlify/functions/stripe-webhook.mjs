import { getStore } from '@netlify/blobs';
import { sendConfirmation, shouldConfirm } from '../lib/checkout/enrollment-email.js';
import { sendErrorAlert } from '../lib/checkout/alerts.js';
import { claimEnrollment, enrollmentStore } from '../lib/checkout/deferred-enrollment.js';
import { handleEvent, verifyStripeSignature } from '../lib/checkout/stripe-webhook.js';

export default async function stripeWebhook(request) {
  if (request.method !== 'POST') return new Response('Method not allowed', { status: 405, headers: { Allow: 'POST' } });

  try {
    if (!process.env.STRIPE_WEBHOOK_SECRET) throw new Error('STRIPE_WEBHOOK_SECRET is not configured');
    if (!process.env.STRIPE_SECRET_KEY) throw new Error('STRIPE_SECRET_KEY is not configured');

    const payload = await request.text();
    verifyStripeSignature(payload, request.headers.get('stripe-signature'), process.env.STRIPE_WEBHOOK_SECRET);
    const claim = (session, stripe) => claimEnrollment(session, stripe, enrollmentStore(getStore));
    const event = JSON.parse(payload);
    const confirm = shouldConfirm(event, process.env.ENROLLMENT_CONFIRMATION_EMAIL)
      ? (session, invoice) => sendConfirmation(session, invoice, enrollmentStore(getStore)) : undefined;
    await handleEvent(event, claim, confirm);
    return Response.json({ received: true });
  } catch (error) {
    console.error(error);
    await sendErrorAlert('Italian School Stripe webhook error', {
      message: error.message,
      stack: error.stack,
      requestId: request.headers.get('x-nf-request-id'),
    });
    return new Response('Webhook error', { status: 400 });
  }
}
