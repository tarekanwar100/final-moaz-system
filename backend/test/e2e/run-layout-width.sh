#!/bin/bash
# Runs the layout-width E2E (shell never wider than the viewport at 390, 1366 and 1440 px).
# Stage 1 needs only the running API on E2E_APP_BASE (default port 3937). Stage 2 (session views) runs only when
# E2E_USER and E2E_PASSWORD are exported by the caller; keep them out of shell history and output.
# Login is rate limited (5 attempts per 15 minutes per address), so run stage 2 at most once per window.
# The API also allows 120 requests per minute per address; stage 2 paces its page loads (E2E_PACE_MS, default 65000),
# so a full run takes about 4 to 5 minutes. Wait a minute after any other browser run before starting it.
set -uo pipefail
export E2E_APP_BASE="${E2E_APP_BASE:-http://127.0.0.1:3937}"
export CHROME_PATH="${CHROME_PATH:-/usr/bin/chromium}"
cd /workspace/agent/work/v40-release/backend
env -u HTTP_PROXY -u HTTPS_PROXY -u http_proxy -u https_proxy NO_PROXY=127.0.0.1,localhost no_proxy=127.0.0.1,localhost timeout 600 node test/e2e/layout-width.e2e.mjs
