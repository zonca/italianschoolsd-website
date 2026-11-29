#!/usr/bin/env bash
# Rebuild the January 2027 adult languages flyer (1080x1350 PNG and a one-page PDF).
set -euo pipefail
cd "$(dirname "$0")"
if [ -z "${CHROME_BIN:-}" ]; then
  CHROME_BIN="$(ls -1d "$HOME"/.cache/ms-playwright/chromium-*/chrome-linux*/chrome 2>/dev/null | tail -n 1 || true)"
fi
CHROME_BIN="$CHROME_BIN" node build.js
