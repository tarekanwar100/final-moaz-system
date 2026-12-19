import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

// Regression test (phase 2, workflow C): the customer-transfer FX reference rate was computed with Number division and
// toFixed(10). Floating point loses digits for rates with many significant digits, so the stored reference rate could
// differ from the exact ratio of the two market rates. The rate must come from exact BigInt arithmetic.
const here = path.dirname(fileURLToPath(import.meta.url));
const src = readFileSync(path.join(here, '../src/customer-transfer-routes.ts'), 'utf8');

// Exact mirror of the helpers used by the route (same arithmetic, no floating point).
const decimalScaled = (value) => { const [whole, frac = ''] = value.split('.'); return BigInt(whole) * 10_000_000_000n + BigInt((frac + '0000000000').slice(0, 10)); };
const roundDiv = (n, d) => (n + d / 2n) / d;
const scaledRatioText = (scaled) => { const whole = scaled / 10_000_000_000n; const frac = (scaled % 10_000_000_000n).toString().padStart(10, '0'); return `${whole}.${frac}`; };
const ratio = (fromMarket, toMarket) => scaledRatioText(roundDiv(decimalScaled(fromMarket) * 10_000_000_000n, decimalScaled(toMarket)));

test('route computes the FX reference rate with exact BigInt division, not Number division', () => {
  assert.doesNotMatch(src, /Number\(fromMarket\)\s*\/\s*Number\(toMarket\)/);
  assert.doesNotMatch(src, /\.toFixed\(10\)/);
  assert.match(src, /fxReferenceRate = scaledRatioText\(roundDiv\(fm\*10_000_000_000n, tm\)\)/);
});

test('exact ratio keeps every digit where floating point would not', () => {
  // 1234567890123.4567890123 / 1 has 23 significant digits; Number cannot hold them.
  assert.equal(ratio('1234567890123.4567890123', '1'), '1234567890123.4567890123');
  assert.notEqual(String((1234567890123.4567890123 / 1).toFixed(10)), '1234567890123.4567890123');
});

test('ratio is rounded half-up to 10 decimals and padded', () => {
  assert.equal(ratio('3.125', '3.2'), '0.9765625000');
  assert.equal(ratio('1', '3'), '0.3333333333');
  assert.equal(ratio('2', '3'), '0.6666666667');
  assert.equal(ratio('1', '1'), '1.0000000000');
  assert.equal(ratio('0.0000000001', '1'), '0.0000000001');
});
