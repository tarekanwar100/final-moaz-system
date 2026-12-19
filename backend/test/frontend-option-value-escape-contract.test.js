import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

// Regression test (phase 2, workflow H): currency codes were written into <option value="..."> with raw string
// concatenation. Codes come from the server today, but a value containing a quote would break out of the attribute.
// Every option value built in these two views must go through the escape helper.
const here = path.dirname(fileURLToPath(import.meta.url));
const js = (name) => readFileSync(path.resolve(here, '../../assets/js', name), 'utf8');

test('swap view escapes the currency code written into option values', () => {
  const src = js('views-swap.js');
  assert.match(src, /const optFor = \(r\) => '<option value="' \+ U\.esc\(r\.currency\) \+ '">'/);
  assert.doesNotMatch(src, /'<option value="' \+ r\.currency \+/);
});

test('account transfer view escapes the currency code written into option values', () => {
  const src = js('views-accxfer.js');
  assert.match(src, /'<option value="' \+ U\.esc\(b\.currency\) \+ '"'/);
  assert.doesNotMatch(src, /'<option value="' \+ b\.currency \+/);
});
