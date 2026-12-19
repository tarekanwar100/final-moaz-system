#!/bin/bash
# Runs the phase 2 ledger E2E against the phase 2 throwaway database and its API (port 3927).
# Secrets are loaded from the tools secrets file and never printed.
set -uo pipefail
export DB_NAME=maadh_phase2_test
export E2E_API_BASE="${E2E_API_BASE:-http://127.0.0.1:3927}"
. /workspace/agent/work/v40-scripts/db-urls.sh
set -a; . /workspace/agent/work/v40-tools/secrets/app-secrets.env; set +a
cd /workspace/agent/work/v40-release/backend
env -u NODE_USE_ENV_PROXY -u HTTP_PROXY -u HTTPS_PROXY -u http_proxy -u https_proxy timeout 600 node test/e2e/phase2-ledger.e2e.mjs
