[![Netlify Status](https://api.netlify.com/api/v1/badges/188af8fb-aeab-4514-9937-3567ca350205/deploy-status)](https://app.netlify.com/sites/italianschoolsd/deploys)

# Website of the Italian school of San Diego

All instructors of the [Italian language school in San Diego](https://www.italianschoolsd.com/about/) are mother-tongue Italian, they teach to kids and adults.

See the [available Italian in-person classes in San Diego](https://www.italianschoolsd.com/classes), they are split in 2 tracks, one for people looking to learn Italian, one for kids that have Italian heritage and want to follow the same program taught in Italy's public school system.

Classes are online and in-person in Kearny Mesa, San Diego

## Stripe Checkout

Class enrollment uses Netlify Functions and Stripe Checkout. See the [deferred billing runbook](docs/deferred-class-billing.md) to verify saved-card enrollments and set up a new term.

Required Netlify environment variables:

- `STRIPE_SECRET_KEY` (server API key for Checkout Sessions, SetupIntents, invoices, invoice items, subscriptions, and Stripe Tax calculations for book add-ons)
- `STRIPE_WEBHOOK_SECRET`
- `RESEND_API_KEY`
- `CHECKOUT_ALERT_FROM` (default: `Italian School Alerts <alerts@sandiegodata.science>`)
- `CHECKOUT_ALERT_TO` (default: `andrea.zonca@gmail.com`)
- `CHECKOUT_ALERT_REPLY_TO` (default: `andrea.zonca@gmail.com`)

Configure a Stripe webhook endpoint at:

```text
https://www.italianschoolsd.com/.netlify/functions/stripe-webhook
```

Subscribe it to at least:

- `checkout.session.completed`

The [checkout function](netlify/functions/create-checkout-session.js) uses the [server-side class catalog](netlify/lib/checkout/catalog.js). The [Stripe webhook](netlify/functions/stripe-webhook.mjs) schedules deferred invoices and sends the [enrollment confirmation email](netlify/lib/checkout/enrollment-email.js). The [checkout and billing tests](tests/netlify-functions) run with `npm run test:functions`. Page content uses the `stripe-checkout` shortcode with the class ID and display prices. Keep Stripe credentials in Netlify and authoritative checkout amounts in the catalog and term data.

Monthly checkout is for one student at a time. The catalog determines the amount and installment count, and students accept the monthly commitment on the website form. Immediate monthly checkout creates a Stripe subscription that the webhook ends after the configured installments. Deferred enrollment uses scheduled invoices.

Pay-in-full same-class family enrollment is selected on the website checkout form: the first student is the main line item, and additional students from the same family are charged at 90% tuition. Eligible classes show book quantity on the website checkout form, then Stripe Checkout shows the final line items. Monthly checkout is limited to one student and at most one book.

## Website analytics and relocation content

Cloudflare Web Analytics setup, safe read-only access, the reporting script,
sampling limits, and follow-up measurement are documented in
[the analytics runbook](docs/cloudflare-web-analytics.md).
