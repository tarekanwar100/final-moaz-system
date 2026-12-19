import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

// Regression test (phase 2, workflow E): a customer receipt that was later reversed still counted as paid in the
// outstanding-invoice check, so re-applying the same amount was refused with RECEIPT_EXCEEDS_OUTSTANDING even though
// the reversal had already restored the customer debt. The paid sum must ignore receipts whose document is reversed.
const here = path.dirname(fileURLToPath(import.meta.url));
const route = readFileSync(path.join(here, '../src/receivables-reversal-reconciliation-routes.ts'), 'utf8');

test('outstanding check excludes receipts whose financial document is reversed', () => {
  const start = route.indexOf('const already=await client.query');
  assert.ok(start > 0, 'paid-sum query must exist');
  const block = route.slice(start, start + 600);
  assert.match(block, /JOIN financial_documents d ON d\.office_id=r\.office_id AND d\.id=r\.document_id/);
  assert.match(block, /d\.status<>'reversed'/);
});

test('outstanding check still refuses over-application and keeps its error code', () => {
  assert.match(route, /RECEIPT_EXCEEDS_OUTSTANDING/);
  assert.match(route, /BigInt\(input\.amountMinor\)>outstanding/);
});

test('reversal marks the receipt document reversed (the status the paid sum depends on)', () => {
  assert.match(route, /UPDATE financial_documents SET status='reversed' WHERE office_id=\$1 AND id=\$2/);
});
