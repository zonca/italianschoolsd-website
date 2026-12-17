import { getStore } from '@netlify/blobs';
import { confirmation, page } from '../lib/checkout/enrollment-confirmation.js';
import { enrollmentStore } from '../lib/checkout/deferred-enrollment.js';
import { stripeRequest } from '../lib/checkout/stripe-request.js';

export default async function enrollmentConfirmation(request) {
  if (request.method !== 'GET') {
    return new Response('Method not allowed', { status: 405, headers: { Allow: 'GET' } });
  }

  let result;
  try {
    const query = new URL(request.url).searchParams;
    result = await confirmation(query.get('session_id') || '', query.get('checked') === '1', stripeRequest, () => enrollmentStore(getStore));
  } catch (error) {
    console.error('Unable to read the Stripe enrollment status:', error.name);
    result = page(503, 'Enrollment status is temporarily unavailable',
      '<p>Refresh this page in a moment or email <a href="mailto:info@italianschoolsd.com">info@italianschoolsd.com</a> for help.</p>');
  }
  return new Response(result.body, { status: result.statusCode, headers: result.headers });
}
