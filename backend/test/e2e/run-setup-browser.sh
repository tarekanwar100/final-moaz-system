#!/bin/bash
# Runs the first-time setup browser E2E. It starts its own API processes on TEST_DATABASE_URL (a throwaway database
# whose name contains test or scratch) and needs Chromium from CHROME_PATH (default /usr/bin/chromium) and puppeteer-core from PUPPETEER_CORE_PATH.
set -uo pipefail
BACKEND_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")/../.." && pwd)"
export CHROME_PATH="${CHROME_PATH:-/usr/bin/chromium}"
export PUPPETEER_CORE_PATH="${PUPPETEER_CORE_PATH:-/pnpm/global/5/.pnpm/puppeteer-core@25.19.0_yauzl@3.4.0/node_modules/puppeteer-core}"
cd "$BACKEND_DIR" || exit 1
if [ -z "${TEST_DATABASE_URL:-}" ]; then echo "TEST_DATABASE_URL is required"; exit 2; fi
env -u HTTP_PROXY -u HTTPS_PROXY -u http_proxy -u https_proxy NO_PROXY=127.0.0.1,localhost no_proxy=127.0.0.1,localhost timeout 900 node test/e2e/setup-browser.e2e.mjs
