#!/bin/bash
# Runs the inter-office E2E against the phase 3b throwaway database (maadh_p3b_test) and its API on port 3947.
# Secrets are loaded from the tools secrets file and never printed.
set -uo pipefail
export DB_NAME=maadh_p3b_test
export E2E_API_BASE="${E2E_API_BASE:-http://127.0.0.1:3947}"
. /workspace/agent/work/v40-scripts/db-urls.sh
set -a; . /workspace/agent/work/v40-tools/secrets/app-secrets.env; set +a
cd /workspace/agent/work/v40-release/backend
env -u NODE_USE_ENV_PROXY -u HTTP_PROXY -u HTTPS_PROXY -u http_proxy -u https_proxy timeout 600 node test/e2e/interoffice.e2e.mjs
