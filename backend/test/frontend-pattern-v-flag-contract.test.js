// Regression contract: every HTML pattern attribute in the front-end scripts must compile with the RegExp v flag.
// Modern Chrome compiles input pattern attributes in v-mode, where an unescaped "-" inside a character class is a
// syntax error. The browser then throws on requestSubmit. Found during the phase 3 browser walkthrough (user creation form).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readdirSync, readFileSync } from 'node:fs';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';

const jsDir = join(dirname(fileURLToPath(import.meta.url)), '..', '..', 'assets', 'js');

test('every pattern attribute in assets/js compiles with the v flag', () => {
  const found = [];
  const invalid = [];
  for (const file of readdirSync(jsDir).filter((f) => f.endsWith('.js'))) {
    const source = readFileSync(join(jsDir, file), 'utf8');
    for (const m of source.matchAll(/pattern=\\?"([^"\\]*(?:\\.[^"\\]*)*)\\?"/g)) {
      const pattern = m[1].replace(/\\\\/g, '\\');
      found.push(`${file}:${pattern}`);
      try {
        new RegExp(`^(?:${pattern})$`, 'v');
      } catch (e) {
        invalid.push(`${file}: ${pattern}`);
      }
    }
  }
  assert.ok(found.length >= 1, 'expected to find pattern attributes in assets/js');
  assert.deepEqual(invalid, [], 'pattern attributes rejected under the v flag: ' + invalid.join(', '));
});

test('the username pattern accepts normal usernames and rejects spaces', () => {
  const source = readFileSync(join(jsDir, 'cloud-app.js'), 'utf8');
  assert.ok(source.includes('pattern="[a-zA-Z0-9._\\-]+"'));
  const re = new RegExp('^(?:[a-zA-Z0-9._\\-]+)$', 'v');
  assert.ok(re.test('ali.k-1_x'));
  assert.ok(!re.test('ali k'));
});
