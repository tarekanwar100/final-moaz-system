'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const root = path.resolve(__dirname, '..');
const css = fs.readFileSync(path.join(root, 'assets/css/print.css'), 'utf8');

test('print stylesheet declares A4 and A5 paper profiles with Arabic RTL output', () => {
  assert.match(css, /@page\s*\{\s*size:\s*A4\s+portrait/);
  assert.match(css, /@page\s+a5sheet\s*\{\s*size:\s*A5\s+portrait/);
  assert.match(css, /direction:\s*rtl\s*!important/);
});

test('print stylesheet removes application chrome and restores full-width statement area', () => {
  assert.match(css, /#sidebar,\s*#topbar,\s*#tabbar[\s\S]*display:\s*none\s*!important/);
  assert.match(css, /\.sheet-scroll\s*\{\s*display:\s*block\s*!important;\s*overflow:\s*visible/);
  assert.match(css, /\.view-inner\s*\{[\s\S]*width:\s*100%\s*!important/);
});

test('print output suppresses visible scrollbars without changing on-screen scrolling', () => {
  assert.match(css, /scrollbar-width:\s*none\s*!important/);
  assert.match(css, /\*::-webkit-scrollbar[\s\S]*display:\s*none\s*!important/);
  assert.match(css, /\.sheet-scroll\s*\{[\s\S]*overflow:\s*visible\s*!important/);
});

test('long statement tables repeat thead and avoid splitting individual movement rows', () => {
  assert.match(css, /\.sheet thead\s*\{\s*display:\s*table-header-group\s*!important/);
  assert.match(css, /\.sheet tr\s*\{\s*page-break-inside:\s*avoid\s*!important;\s*break-inside:\s*avoid/);
  assert.match(css, /\.sheet table\.items[\s\S]*break-inside:\s*auto\s*!important/);
});

test('release version and service-worker cache are aligned', () => {
  const version = fs.readFileSync(path.join(root, 'assets/js/version.js'), 'utf8');
  const sw = fs.readFileSync(path.join(root, 'sw.js'), 'utf8');
  const manifest = JSON.parse(fs.readFileSync(path.join(root, 'version.json'), 'utf8'));
  const current = version.match(/version:\s*'([^']+)'/)?.[1];
  assert.ok(current, 'app release version exists');
  assert.match(sw, new RegExp('maadh-central-v' + current));
  assert.equal(manifest.version, current);
});
