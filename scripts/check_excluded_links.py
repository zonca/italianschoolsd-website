#!/usr/bin/env python3
"""Check website URLs that are excluded from GitHub Actions' lychee link checker.

Discovers excluded patterns from `.lycheeignore` and `.github/workflows/main.yml`,
scans `site/content/` and `site/layouts/` for matching `http(s)://` URLs,
skips known-blocked/auth-gated targets, and verifies the remaining URLs locally.
"""

from __future__ import annotations

import argparse
import re
import shutil
import subprocess
import sys
from pathlib import Path

REPO_ROOT = Path(__file__).resolve().parent.parent
PLAYWRIGHT_PYTHON = Path.home() / ".local/share/uv/tools/playwright/bin/python"
USER_AGENT = (
    "Mozilla/5.0 (X11; Linux x86_64) AppleWebKit/537.36 "
    "(KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36"
)

SKIP_RULES: list[tuple[re.Pattern[str], str]] = [
    (re.compile(r"waveapps\.com", re.I), "historical Wave payment link"),
    (
        re.compile(
            r"docs\.google\.com/forms/d/e/1FAIpQLSeRK4odhQ0PG6x-6UHt70wRT0AaLRIUdBVZyPmk2a_vR2UhKQ",
            re.I,
        ),
        "requires Google sign-in",
    ),
    (
        re.compile(r"integrazionemigranti\.gov\.it", re.I),
        "blocked by Cloudflare WAF (HTTP 403)",
    ),
    (
        re.compile(r"twitter\.com/DavidElfstrom/status/1424069532117880841", re.I),
        "protected X/Twitter post",
    ),
]


def load_exclusion_patterns() -> list[re.Pattern[str]]:
    """Load regex patterns from `.lycheeignore` and `.github/workflows/main.yml`."""
    patterns: list[str] = []

    lycheeignore = REPO_ROOT / ".lycheeignore"
    if lycheeignore.is_file():
        for raw_line in lycheeignore.read_text(encoding="utf-8").splitlines():
            line = raw_line.strip()
            if not line or line.startswith("#"):
                continue
            patterns.append(line)

    workflow = REPO_ROOT / ".github/workflows/main.yml"
    if workflow.is_file():
        text = workflow.read_text(encoding="utf-8")
        patterns.extend(re.findall(r"--exclude\s+(\S+)", text))

    compiled: list[re.Pattern[str]] = []
    for pat in patterns:
        try:
            compiled.append(re.compile(pat, re.I))
        except re.error as exc:
            print(f"Warning: skipping invalid regex {pat!r}: {exc}", file=sys.stderr)
    return compiled


def find_excluded_urls(patterns: list[re.Pattern[str]]) -> dict[str, list[str]]:
    """Return `{url: [relative_file, ...]}` for all excluded http(s) URLs in `site/`."""
    url_re = re.compile(r"https?://[^\s)\"'>]+")
    found: dict[str, set[str]] = {}

    for subdir in ("site/content", "site/layouts"):
        base = REPO_ROOT / subdir
        if not base.is_dir():
            continue
        for path in sorted(base.rglob("*")):
            if not path.is_file() or path.suffix in {".png", ".jpg", ".jpeg", ".pdf", ".webp"}:
                continue
            try:
                content = path.read_text(encoding="utf-8")
            except UnicodeDecodeError:
                continue
            rel = str(path.relative_to(REPO_ROOT))
            for url in url_re.findall(content):
                url_clean = url.rstrip(".,;:")
                if any(p.search(url_clean) for p in patterns):
                    found.setdefault(url_clean, set()).add(rel)

    return {url: sorted(files) for url, files in sorted(found.items())}


def skip_reason(url: str) -> str | None:
    """Return the skip reason if `url` matches a known-blocked pattern."""
    for pattern, reason in SKIP_RULES:
        if pattern.search(url):
            return reason
    return None


def check_with_curl(url: str) -> tuple[bool, str]:
    """Check `url` via curl GET; return `(ok, detail)`."""
    if not shutil.which("curl"):
        return False, "curl not found"
    res = subprocess.run(
        [
            "curl",
            "-sSL",
            "-A",
            USER_AGENT,
            "--max-time",
            "15",
            "-o",
            "/dev/null",
            "-w",
            "%{http_code} %{url_effective}",
            url,
        ],
        capture_output=True,
        text=True,
        check=False,
    )
    if res.returncode != 0:
        return False, f"curl exit {res.returncode}: {res.stderr.strip()}"
    parts = res.stdout.strip().split(" ", 1)
    code_str = parts[0] if parts else "000"
    final_url = parts[1] if len(parts) > 1 else url
    ok = code_str.isdigit() and 200 <= int(code_str) < 400
    return ok, f"HTTP {code_str} ({final_url})"


def check_with_playwright(urls: list[str]) -> dict[str, tuple[bool, str]]:
    """Check `urls` in headless Chromium via the local Playwright tool."""
    python_bin = str(PLAYWRIGHT_PYTHON) if PLAYWRIGHT_PYTHON.is_file() else sys.executable
    script = """
import json, sys
from playwright.sync_api import sync_playwright

urls = json.loads(sys.argv[1])
results = {}
with sync_playwright() as p:
    browser = p.chromium.launch(headless=True)
    context = browser.new_context(user_agent=sys.argv[2])
    page = context.new_page()
    for url in urls:
        try:
            resp = page.goto(url, wait_until="domcontentloaded", timeout=20000)
            status = resp.status if resp else 0
            title = (page.title() or "").strip()
            ok = 200 <= status < 400 and title != "Pagina non disponibile"
            detail = f"HTTP {status} title={title!r}"
            results[url] = [ok, detail]
        except Exception as exc:
            results[url] = [False, str(exc)]
    browser.close()
print(json.dumps(results))
"""
    import json

    res = subprocess.run(
        [python_bin, "-c", script, json.dumps(urls), USER_AGENT],
        capture_output=True,
        text=True,
        check=False,
    )
    if res.returncode != 0:
        return {u: (False, f"playwright error: {res.stderr.strip()}") for u in urls}
    raw = json.loads(res.stdout)
    return {u: (bool(v[0]), str(v[1])) for u, v in raw.items()}


def main() -> int:
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument(
        "--include-blocked",
        action="store_true",
        help="Also test URLs in SKIP_RULES instead of skipping them.",
    )
    args = parser.parse_args()

    patterns = load_exclusion_patterns()
    urls = find_excluded_urls(patterns)
    if not urls:
        print("No excluded URLs found.")
        return 0

    to_check: list[str] = []
    for url in urls:
        reason = None if args.include_blocked else skip_reason(url)
        if reason:
            print(f"[SKIP] {url} ({reason})")
        else:
            to_check.append(url)

    failures = 0
    needs_browser: list[str] = []
    for url in to_check:
        ok, detail = check_with_curl(url)
        if ok:
            print(f"[OK]   {url} -> {detail}")
        else:
            needs_browser.append(url)

    if needs_browser:
        browser_results = check_with_playwright(needs_browser)
        for url in needs_browser:
            ok, detail = browser_results[url]
            tag = "[OK]  " if ok else "[FAIL]"
            print(f"{tag} {url} -> {detail}")
            if not ok:
                failures += 1

    print(f"\nChecked {len(to_check)} URL(s), skipped {len(urls) - len(to_check)}, failed {failures}.")
    return 1 if failures else 0


if __name__ == "__main__":
    raise SystemExit(main())
