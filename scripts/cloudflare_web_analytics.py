#!/usr/bin/env python3
"""Read Cloudflare Web Analytics pageviews without logging credentials."""
import argparse
from datetime import date, timedelta
import getpass
import json
import os
from pathlib import Path
import sys
import urllib.error
import urllib.request

QUERY = '''query($account: String!, $filter: AccountRumPageloadEventsAdaptiveGroupsFilter_InputObject!) {
  viewer {
    accounts(filter: {accountTag: $account}) {
      pages: rumPageloadEventsAdaptiveGroups(limit: 10000, filter: $filter) {
        count
        avg { sampleInterval }
        dimensions { requestPath }
      }
    }
  }
}'''


def fetch_day(token, account, site, host, start, end):
    payload = {"query": QUERY, "variables": {
        "account": account,
        "filter": {"siteTag": site, "requestHost": host,
                   "datetime_geq": start.isoformat() + "T00:00:00Z",
                   "datetime_lt": end.isoformat() + "T00:00:00Z"},
    }}
    request = urllib.request.Request(
        "https://api.cloudflare.com/client/v4/graphql",
        data=json.dumps(payload).encode(),
        headers={"Authorization": "Bearer " + token,
                 "Content-Type": "application/json"},
    )
    try:
        with urllib.request.urlopen(request, timeout=45) as response:
            result = json.load(response)
    except urllib.error.HTTPError as exc:
        raise RuntimeError(f"Cloudflare HTTP {exc.code}; check token, permissions, and limits") from None
    except (urllib.error.URLError, TimeoutError, ValueError):
        raise RuntimeError("Cloudflare request failed or returned invalid JSON") from None
    if result.get("errors"):
        # Do not echo provider errors, which may contain request details.
        raise RuntimeError("Cloudflare GraphQL errors; check account, schema, access, and date limits")
    accounts = ((result.get("data") or {}).get("viewer") or {}).get("accounts")
    if not accounts or len(accounts) != 1 or "pages" not in accounts[0]:
        raise RuntimeError("Cloudflare returned no accessible account or dataset")
    rows = accounts[0]["pages"]
    if rows is None or len(rows) >= 10000:
        raise RuntimeError("Missing or potentially truncated data; narrow the time range")
    return rows


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--start", type=date.fromisoformat, required=True, help="Inclusive UTC date")
    parser.add_argument("--end", type=date.fromisoformat, required=True, help="Exclusive UTC date")
    parser.add_argument("--account", default=os.environ.get("CF_ACCOUNT_ID"))
    parser.add_argument("--site", default=os.environ.get("CF_WEB_ANALYTICS_SITE_TAG"))
    parser.add_argument("--host", default="www.italianschoolsd.com")
    parser.add_argument("--prefix", default="/digital-nomad-italy/")
    parser.add_argument("--output", type=Path, help="Optional JSON report file")
    args = parser.parse_args()
    if not args.account or not args.site:
        parser.error("Set --account and --site, or CF_ACCOUNT_ID and CF_WEB_ANALYTICS_SITE_TAG")
    if not 0 < (args.end - args.start).days <= 366:
        parser.error("Use a positive date range of at most 366 days")
    token = os.environ.get("CF_API_TOKEN") or getpass.getpass("Cloudflare analytics token: ")
    if not token:
        parser.error("An analytics token is required")
    pages = {}
    daily = []
    sampled = False
    day = args.start
    while day < args.end:
        rows = fetch_day(token, args.account, args.site, args.host, day, day + timedelta(days=1))
        sitewide = section = 0
        for row in rows:
            count = row["count"]
            path = row["dimensions"]["requestPath"]
            interval = row["avg"]["sampleInterval"]
            sampled = sampled or interval > 1
            sitewide += count
            # Include a landing URL without its usual trailing slash.
            if path == args.prefix.rstrip("/") or path.startswith(args.prefix):
                section += count
                pages[path] = pages.get(path, 0) + count
        daily.append({"date": day.isoformat(), "sitewide_pageviews": sitewide,
                      "section_pageviews": section})
        day += timedelta(days=1)
    report = {"start_inclusive_utc": args.start.isoformat(),
              "end_exclusive_utc": args.end.isoformat(),
              "host": args.host, "prefix": args.prefix,
              "sampled": sampled,
              "sitewide_pageviews": sum(d["sitewide_pageviews"] for d in daily),
              "section_pageviews": sum(d["section_pageviews"] for d in daily),
              "pages": dict(sorted(pages.items())), "daily": daily}
    output = json.dumps(report, indent=2) + "\n"
    if args.output:
        args.output.write_text(output, encoding="utf-8")
    else:
        sys.stdout.write(output)


if __name__ == "__main__":
    try:
        main()
    except (RuntimeError, OSError, KeyError, TypeError) as exc:
        # Keep failures distinct from a genuine zero count; no partial report.
        print("Analytics report failed:", str(exc), file=sys.stderr)
        sys.exit(1)
