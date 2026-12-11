# Cloudflare Web Analytics runbook

This site uses Cloudflare Web Analytics for browser pageview measurement. The
site is built with Hugo and deployed by Netlify (`netlify.toml`); analytics access
does not require a Worker deployment, a DNS change, or a `wrangler` login.

## Configuration and identifiers

The beacon is included once by `site/layouts/partials/head.html`. Its public
browser token is `c4e42fc9e6124c949b8ba48b90f13994`. This token identifies the beacon
and is expected in public HTML. It cannot authenticate an analytics API request.

The API identifiers verified on 2026-12-11 are:

| Setting | Value | Purpose |
| --- | --- | --- |
| Account | `8afdc54cdf91ab85f6133686a7fb8c44` | Account filter in GraphQL |
| Site tag | `48e5fd78d9584123a3c5152b5da69040` | Site filter in the pageview dataset |
| Hostname | `www.italianschoolsd.com` | Production host filter |
| Section | `/digital-nomad-italy/` | Landing page and descendants |

These identifiers are not secrets. The site tag and browser token are different
values. Confusing them can produce an empty report. The API site tag was checked
against rows whose `requestHost` was `www.italianschoolsd.com`.

## Read-only access and secret handling

Use the Cloudflare account associated with `andrea@italianschoolsd.com`. An API
key belonging to another account will not acquire access to this site's data.
The existing token is named **Account Analytics Read (Web Analytics)** and was
stored in the corresponding `dash.cloudflare.com` Bitwarden login's notes.
Store replacement credentials in the vault, never this repository.

1. Use an existing, valid Bitwarden session. If notes look stale, run `bw sync`
   and retrieve the item again in-process. A previously running CLI cache may
   predate the token's creation.
2. Retrieve only the needed credential in-process, with command output captured.
   Never print a vault item, notes, a password, a session token, or the API token.
3. Supply the token as `CF_API_TOKEN` in a child process environment, or let the
   report script request it through a hidden terminal prompt. Do not pass the
   secret as a command argument or paste it into a saved shell command.
4. If replacing access, create an account-scoped token with
   **Account / Account Analytics / Read** for this account. Confirm access with a
   small data query. An active-token verification alone does not prove data access.
5. Keep permissions limited to reading analytics. Rotate/revoke obsolete tokens
   in Cloudflare and update the vault together. Do not change production settings
   merely to troubleshoot a read query.

For dashboard inspection, select the correct account and Web Analytics site,
then match the hostname, date range, path, and bot filters used in your report.
If login is blocked by verification, use the authorized API token; do not try to
bypass the verification challenge.

## Reproduce a section report

Python 3 is sufficient; the script has no third-party dependencies. Set these
non-secret values, then run the script from the repository root:

```bash
export CF_ACCOUNT_ID=8afdc54cdf91ab85f6133686a7fb8c44
export CF_WEB_ANALYTICS_SITE_TAG=48e5fd78d9584123a3c5152b5da69040
python3 scripts/cloudflare_web_analytics.py \
  --start 2026-11-11 --end 2026-12-11 \
  --output /path/outside/repository/analytics.json
```

Choose an actual output path outside git. Without `--output`, the aggregate
report is printed. If `CF_API_TOKEN` is absent, enter the token at the script's
hidden prompt. An agent should load it directly from the vault into the child
process instead of asking someone to share it in chat.

Dates are UTC: start is inclusive, end is exclusive at midnight. The example
covers 30 complete days. The script queries one day at a time, groups by path,
checks the account response, and aggregates all days before writing a report.
It includes the landing path with or without its trailing slash. Use `--prefix`
for another section or the older San Diego entry page, and `--host` if deliberately
measuring a different hostname.

The query in the script uses `viewer.accounts`, the
`rumPageloadEventsAdaptiveGroups` dataset, `count`, `dimensions.requestPath`, and
`avg.sampleInterval`. Variables carry the account and filter values. The API
endpoint is `https://api.cloudflare.com/client/v4/graphql` and authentication is
an `Authorization: Bearer` header. The dataset and fields were verified through
schema introspection and a production read on 2026-12-11.

HTTP failures, GraphQL errors (including those inside HTTP 200 responses), missing
accounts, null data, and a full 10,000-row result fail the command. A failure must
never be reported as zero traffic. The tool does not emit a partial report on a
failed run. If reusing an output filename, check the command exit code and file
date so an older successful report is not mistaken for a new result.

## Interpret the numbers

A pageview is not a person, a form submission, or proof of search traffic. This
tool reports pageviews; it does not report unique visitors or conversions.
Cloudflare's visit metric has a different definition from pageviews, so do not
substitute one label for the other. See the official
[metric definitions](https://developers.cloudflare.com/web-analytics/data-metrics/high-level-metrics/).

Cloudflare can return estimates from an adaptively sampled dataset. The script
marks `sampled: true` when a returned group's average sample interval exceeds 1.
It uses Cloudflare's reported counts directly; it does not multiply them again.
An empty result still needs the correct account/site/host/date checks, and a zero
at very low volume is not evidence that nobody ever visited. Query granularity
and sampling can change the result. See
[Cloudflare sampling](https://developers.cloudflare.com/analytics/graphql-api/sampling/).

The filter currently includes all bot classifications. If comparing a dashboard
that excludes bots, align that setting before interpreting a discrepancy. The
beacon also depends on browser execution: blockers, failed script loads, and
visits without measurement will not necessarily appear. Avoid generating visits
to production pages just to test copy; inspect the local build or deploy preview.

## Verified baseline and organic search follow-up

For **2026-11-11 inclusive to 2026-12-11 exclusive**, the daily-query report
returned **2 section pageviews** (both on the landing path) and **2,345 sitewide
pageviews**, with sampling present. These are a dated measurement, not a promise
of complete visitor counts. The earlier long-range query reported zero section
pageviews; preserve the difference and query method instead of calling the
section definitively unvisited.

After publication, compare equal complete date windows with the same filters and
query method. Review these separately:

- **Cloudflare:** section and individual-page pageviews, entry/referrer context
  where available, and any measurement failures.
- **Google Search Console:** page-filtered search clicks, impressions, queries,
  click-through rate, and position. Export with the date range and search type.
  Cloudflare totals cannot establish organic search performance on their own.
- **Inquiry form:** submissions in the linked form's own response store. The
  externally hosted Google Form is not covered by this site's beacon. Do not
  calculate a conversion rate without matching dates and attribution.

Keep response contents and personal records in their existing private systems.
Do not add form respondents, tokens, or private account exports to this public
repository. No custom form-click or submission tracking was added in this change.
Search rankings and inquiries need observation after the content is published;
copy and internal links alone do not demonstrate an increase.

## Troubleshooting and maintenance

- **No account or forbidden response:** verify the token's account and analytics
  read permission. `wrangler` OAuth for another account is unrelated.
- **Stale or missing vault notes:** refresh the vault cache before concluding the
  credential is absent. A locked vault requires loading the existing saved
  session according to the local credential-handling guidelines.
- **Empty paths:** first query a known active production host and inspect its site
  tag. Check UTC dates, trailing slashes, and the selected hostname.
- **Schema or retention error:** use the GraphQL schema to inspect the current
  fields and available dataset settings. Shorten the date range; do not invent
  zeros for data outside accessible retention.
- **Missing beacon:** inspect generated HTML and browser network requests for
  `beacon.min.js` and the beacon request. Confirm the public token and one script
  inclusion. Check blockers and any content security policy before changing code.
- **Unexpected totals:** align hostname, dates, bot filters, grouping, and sampling
  before comparing exports. Keep pageviews separate from visits and submissions.

Reference: [GraphQL Analytics API](https://developers.cloudflare.com/analytics/graphql-api/).

## Content review notes

The 2026-12-11 review replaced automatic 5% tax and blanket healthcare claims with
individual assessment steps. Visa pages link to the current Los Angeles checklist
instead of copying volatile income figures. That checklist did not list an FBI
check with federal apostille or notarization of the employer declaration as
universal requirements. Recheck the relevant jurisdiction before future updates.
The residence permit procedure now directs readers to their competent Questura
rather than promising a postal kit everywhere.

Professional roles are described without repeating unverified license counts,
experience durations, guaranteed outcomes, or promises of a private dashboard.
Before adding credentials, verify current admissions and the service actually
covered. The older San Diego page keeps its URL and aliases and directs visitors
to the main guides, while the announcement links to the expanded section.

## Validate changes to the reporting tool

Run `python3 -m unittest discover -s tests/analytics -v`. These checks cover
GraphQL errors inside successful HTTP responses, missing accounts, null or
truncated data, valid empty results, path inclusion, and sampled counts.
The same command runs in the repository's GitHub Actions workflow.
