#!/bin/bash
# Runs the CSP browser E2E against a running API (default http://127.0.0.1:4007). Chromium from CHROME_PATH.
# Stage 2 (session views) runs only when E2E_USER and E2E_PASSWORD are exported by the caller.
set -uo pipefail
export E2E_APP_BASE="${E2E_APP_BASE:-http://127.0.0.1:4007}"
export CHROME_PATH="${CHROME_PATH:-/usr/bin/chromium}"
BACKEND_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")/../.." && pwd)"
cd "$BACKEND_DIR" || exit 1
env -u HTTP_PROXY -u HTTPS_PROXY -u http_proxy -u https_proxy NO_PROXY=127.0.0.1,localhost no_proxy=127.0.0.1,localhost timeout 600 node test/e2e/csp-browser.e2e.mjs
