const { connectLambda } = require('@netlify/blobs');
const { CLASSES } = require('../lib/checkout/catalog');
const { addMonths } = require('../lib/checkout/billing-dates');
const { CONFIRMATION_PATH, enrollmentKey, enrollmentStore, listEnrollmentInvoices } = require('../lib/checkout/deferred-enrollment');
const { stripeRequest } = require('../lib/checkout/stripe-request');

const date = new Intl.DateTimeFormat('en-US', { timeZone: 'America/Los_Angeles', dateStyle: 'long' });
const dollars = new Intl.NumberFormat('en-US', { style: 'currency', currency: 'USD' });

function page(statusCode, title, body, refresh = '') {
  return {
    statusCode,
    headers: {
      'Cache-Control': 'no-store',
      'Content-Type': 'text/html; charset=utf-8',
      'Referrer-Policy': 'no-referrer',
      'X-Robots-Tag': 'noindex',
    },
    body: `<!doctype html>
<html lang="en">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
${refresh ? `<meta http-equiv="refresh" content="4;url=${refresh}">` : ''}
<title>${title} | Italian School of San Diego</title>
<style>
body { margin: 0; color: #242720; background: #f8f7f2; font: 1rem/1.6 system-ui, sans-serif; }
main { box-sizing: border-box; max-width: 42rem; margin: clamp(2rem, 9vw, 6rem) auto; padding: 1.5rem; }
h1 { color: #203d2c; line-height: 1.2; }
a { color: #285840; }
</style>
</head>
<body><main><h1>${title}</h1>${body}</main></body>
</html>`,
  };
}

async function confirmation(sessionId, checked, request, getStore = enrollmentStore) {
  if (!/^cs_(live|test)_[A-Za-z0-9]{1,120}$/.test(sessionId)) {
    return page(400, 'Checkout link required', '<p>Open this page from your completed Stripe checkout.</p>');
  }

  const session = await request(`/checkout/sessions/${sessionId}`, null, { method: 'GET' });
  const meta = session.metadata;
  const section = CLASSES[meta?.class_id];
  if (session.status !== 'complete' || session.mode !== 'setup' || meta?.deferred_billing !== 'true'
      || !section || !session.customer || !session.setup_intent) {
    return page(409, 'Checkout is incomplete', '<p>Finish checkout in Stripe to save your card and enroll.</p>');
  }

  const back = `<p><a href="${section.pagePath}#${section.anchor}">Return to the class page</a></p>`;
  const support = 'Please email <a href="mailto:info@italianschoolsd.com">info@italianschoolsd.com</a>';
  const invoices = await listEnrollmentInvoices(session, request);
  const firstDate = Number(meta.charge_not_before);
  const installmentCount = Number(meta.installments_total);
  const first = invoices.find((invoice) => invoice.metadata.installment_number === '1');
  const scheduled = invoices.length === installmentCount && installmentCount > 0
    && Array.from({ length: installmentCount }, (_, index) => {
      return invoices.some((invoice) => invoice.metadata.installment_number === String(index + 1)
        && (invoice.status === 'paid' || (invoice.status === 'draft' && invoice.auto_advance
          && invoice.automatically_finalizes_at === addMonths(firstDate, index))));
    }).every(Boolean);
  if (scheduled) {
    const timing = first.status === 'paid' ? 'Your first payment was collected.'
      : `Your ${installmentCount === 1 ? 'payment' : 'first payment'} of ${dollars.format(first.amount_due / 100)} is scheduled for ${date.format(firstDate * 1000)} (Pacific Time).`;
    return page(200, 'Enrollment confirmed', `<p>Your card was saved. ${timing}</p>${back}`);
  }

  const owner = await getStore().get(enrollmentKey(session));
  if (owner && owner !== session.id) {
    return page(200, 'Enrollment already started',
      `<p>This email address was already used to enroll in this class. This checkout will not add another charge.</p>
<p>${support} to change your enrollment or add another student.</p>${back}`);
  }
  const checkLink = `${CONFIRMATION_PATH}?session_id=${sessionId}&amp;checked=1`;
  return page(200, 'Card saved',
    `<p>We're confirming your payment schedule. You can check the status here.</p>
<p><a href="${checkLink}">Refresh enrollment status</a></p>
<p>${support} if you need help with this enrollment.</p>${back}`,
    checked ? '' : checkLink);
}

exports.handler = async (event) => {
  if (event.httpMethod !== 'GET') return { statusCode: 405, headers: { Allow: 'GET' }, body: 'Method not allowed' };

  try {
    if (event.blobs) connectLambda(event);
    const query = event.queryStringParameters || {};
    return await confirmation(query.session_id || '', query.checked === '1', stripeRequest);
  } catch (error) {
    console.error('Unable to read the Stripe enrollment status:', error.name);
    return page(503, 'Enrollment status is temporarily unavailable',
      '<p>Refresh this page in a moment or email <a href="mailto:info@italianschoolsd.com">info@italianschoolsd.com</a> for help.</p>');
  }
};

exports._test = { confirmation };
