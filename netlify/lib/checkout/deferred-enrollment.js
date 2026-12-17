const { createHash } = require('node:crypto');
const { getStore } = require('@netlify/blobs');

const CONFIRMATION_PATH = '/.netlify/functions/enrollment-confirmation';
// Include the first production sessions created during the November 2026 rollout.
const DEFERRED_BILLING_LAUNCH = Date.parse('2026-11-22T00:00:00Z') / 1000;

function enrollmentStore() {
  return getStore({ name: 'deferred-class-enrollments', consistency: 'strong' });
}

function enrollmentEmail(session) {
  return (session.customer_details?.email || session.customer_email || '').trim().toLowerCase();
}

function enrollmentKey(session) {
  const email = enrollmentEmail(session);
  const classId = session.metadata?.class_id;
  if (!email || !classId) throw new Error('Deferred enrollment is missing an email or class');
  return createHash('sha256').update(JSON.stringify([session.livemode, classId, email])).digest('hex');
}

async function* stripeList(path, filters, request) {
  const query = new URLSearchParams({ ...filters, limit: '100' });
  for (;;) {
    const page = await request(`${path}?${query}`, null, { method: 'GET' });
    yield* page.data;
    if (!page.has_more) return;
    const last = page.data.at(-1)?.id;
    if (!last || last === query.get('starting_after')) throw new Error(`Cannot paginate ${path}`);
    query.set('starting_after', last);
  }
}

async function listEnrollmentInvoices(session, request) {
  const invoices = [];
  for await (const invoice of stripeList('/invoices', { customer: session.customer }, request)) {
    if (invoice.metadata?.checkout_session_id === session.id) invoices.push(invoice);
  }
  return invoices;
}

async function findExistingEnrollment(session, request) {
  // Invoices that predate the store already reserve the class for this email.
  // Ignore the repeat checkouts whose invoices were marked uncollectible or voided.
  const filters = { status: 'complete', 'created[gte]': String(DEFERRED_BILLING_LAUNCH) };
  for await (const previous of stripeList('/checkout/sessions', filters, request)) {
    if (previous.mode !== 'setup' || previous.metadata?.deferred_billing !== 'true'
        || previous.metadata.class_id !== session.metadata.class_id || !previous.customer
        || enrollmentEmail(previous) !== enrollmentEmail(session)) continue;
    const invoices = await listEnrollmentInvoices(previous, request);
    if (invoices.some((invoice) => ['draft', 'open', 'paid'].includes(invoice.status))) return previous.id;
  }
  return null;
}

async function claimEnrollment(session, request, store = enrollmentStore()) {
  const key = enrollmentKey(session);
  let owner = await store.get(key);
  if (!owner) {
    const candidate = await findExistingEnrollment(session, request) || session.id;
    const result = await store.set(key, candidate, { onlyIfNew: true });
    owner = result.modified ? candidate : await store.get(key);
    if (!owner) throw new Error('Could not read the deferred enrollment reservation');
  }
  return owner === session.id;
}

module.exports = { CONFIRMATION_PATH, claimEnrollment, enrollmentKey, enrollmentStore, listEnrollmentInvoices };
