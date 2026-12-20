import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

// Source-pattern check (reads the file text; does not run the inter-office E2E).
// The approved office timezone is Africa/Tripoli (UTC+2 all year). Africa/Tunis is UTC+1,
// so a branch fixture in Tunis would compute different business dates from the rest of the system.
const backendRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const source = fs.readFileSync(path.join(backendRoot, 'test/e2e/interoffice.e2e.mjs'), 'utf8');

test('inter-office E2E branch fixture uses the approved Africa/Tripoli timezone', () => {
  assert.doesNotMatch(source, /Africa\/Tunis/);
  assert.match(source, /INSERT INTO offices\(code,name,local_currency_code,timezone\) VALUES\('BR2'[^)]*'Africa\/Tripoli'\)/);
});
