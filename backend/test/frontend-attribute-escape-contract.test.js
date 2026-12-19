import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync, readdirSync } from 'node:fs';
import path from 'node:path';
import vm from 'node:vm';
import { fileURLToPath } from 'node:url';

// Regression test (phase 3, innerHTML review): every value written into an HTML attribute by the front end
// (assets/js) must go through the escape helper (U.esc in views, esc in cloud-app.js). The only exceptions are
// expressions that are provably numeric or constant (a ternary between two string literals).
// The scanner below works on the source text, so it can miss a value split across several lines; the review
// table for innerHTML / insertAdjacentHTML lives in RELEASE_REPAIR_LOG_AR.md (R9).
const here = path.dirname(fileURLToPath(import.meta.url));
const assetsDir = path.resolve(here, '../../assets/js');

// attribute value opened in a JS string literal: =" followed by ' + EXPR + '
const CONCAT = /=\\?"'\s*\+\s*([^'"+]+?)\s*\+\s*'/g;
// attribute value in a template literal: ="${EXPR}
const TPL = /=\\?"\$\{([^{}]+)\}/g;
const NUMERIC_LOOP_VARS = new Set(['n', 'i', 'k']);

function isEscWrapped(expr) {
  const e = expr.trim();
  const m = /^(?:U\s*\.\s*)?esc\(/.exec(e);
  if (!m) return false;
  let depth = 0;
  for (let k = m[0].length - 1; k < e.length; k++) {
    if (e[k] === '(') depth++;
    else if (e[k] === ')') {
      depth--;
      if (depth === 0) return k === e.length - 1;
    }
  }
  return false;
}

function isProvablyNumeric(expr) {
  const e = expr.trim();
  if (/^\d+(\.\d+)?$/.test(e)) return true;
  if (NUMERIC_LOOP_VARS.has(e)) return true;
  // Number(...).toFixed(...) always yields a numeric string
  if (/\.toFixed\(/.test(e) && /^\(?\s*(Number\(|\()/.test(e) && e.endsWith(')')) return true;
  return false;
}

function isConstantTernary(expr) {
  const e = expr.trim();
  return /\?\s*'[^']*'\s*:\s*'[^']*'\s*\)?$/.test(e) || /\?\s*"[^"]*"\s*:\s*"[^"]*"\s*\)?$/.test(e);
}

export function findUnescapedAttributeInterpolations(src) {
  const hits = [];
  src.split('\n').forEach((line, idx) => {
    for (const re of [CONCAT, TPL]) {
      re.lastIndex = 0;
      let m;
      while ((m = re.exec(line))) {
        const expr = m[1];
        if (isEscWrapped(expr) || isProvablyNumeric(expr) || isConstantTernary(expr)) continue;
        hits.push({ line: idx + 1, expr: expr.trim() });
      }
    }
  });
  return hits;
}

test('scanner flags a raw attribute value and accepts escaped, numeric and constant ones', () => {
  assert.equal(findUnescapedAttributeInterpolations(`x = '<a href="' + it.href + '">';`).length, 1);
  assert.equal(findUnescapedAttributeInterpolations(`x = '<a href="' + U.esc(it.href) + '">';`).length, 0);
  assert.equal(findUnescapedAttributeInterpolations(`x = '<b data-k="' + n + '">';`).length, 0);
  assert.equal(findUnescapedAttributeInterpolations(`x = '<i class="' + (on ? 'a' : '') + '">';`).length, 0);
  assert.equal(findUnescapedAttributeInterpolations('x = `<i data-id="${row.id}">`;').length, 1);
  assert.equal(findUnescapedAttributeInterpolations('x = `<i data-id="${esc(row.id)}">`;').length, 0);
});

test('no unescaped attribute interpolation in assets/js (mass-edit regression)', () => {
  const files = readdirSync(assetsDir).filter((f) => f.endsWith('.js')).sort();
  const problems = [];
  for (const f of files) {
    const src = readFileSync(path.join(assetsDir, f), 'utf8');
    for (const h of findUnescapedAttributeInterpolations(src)) problems.push(`${f}:${h.line} ${h.expr}`);
  }
  assert.deepEqual(problems, []);
});

test('U.esc keeps strings and numbers as before, and blanks null and undefined', () => {
  const src = readFileSync(path.join(assetsDir, 'util.js'), 'utf8');
  const sandbox = { window: {}, console };
  vm.createContext(sandbox);
  vm.runInContext(src, sandbox);
  const U = sandbox.window.U;
  assert.ok(U && typeof U.esc === 'function', 'util.js exposes U.esc');
  assert.equal(U.esc('<a href="x">&\'</a>'), '&lt;a href=&quot;x&quot;&gt;&amp;&#39;&lt;/a&gt;');
  assert.equal(U.esc(0), '0');
  assert.equal(U.esc(7), '7');
  assert.equal(U.esc(true), 'true');
  assert.equal(U.esc(false), 'false');
  assert.equal(U.esc(''), '');
  // Old concatenation rendered null and undefined as the words; the escape helper renders nothing.
  // Behaviour change recorded in RELEASE_REPAIR_LOG_AR.md (R9); no caller relies on the words.
  assert.equal(U.esc(null), '');
  assert.equal(U.esc(undefined), '');
});
