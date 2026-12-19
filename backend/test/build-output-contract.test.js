import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync, readdirSync } from 'node:fs';

const pkg = JSON.parse(readFileSync(new URL('../package.json', import.meta.url), 'utf8'));

test('build script copies hand-written runtime .js modules into dist', () => {
  assert.match(pkg.scripts.build, /copy-runtime-js\.mjs/);
  const script = readFileSync(new URL('../scripts/copy-runtime-js.mjs', import.meta.url), 'utf8');
  assert.match(script, /endsWith\('\.js'\)/);
});

test('every relative .js import in server sources is a .ts source or a copied .js module', () => {
  const src = new URL('../src/', import.meta.url);
  const files = readdirSync(src);
  for (const f of files.filter((x) => x.endsWith('.ts') && !x.endsWith('.d.ts'))) {
    const text = readFileSync(new URL(f, src), 'utf8');
    for (const m of text.matchAll(/from '\.\/([\w-]+)\.js'/g)) {
      assert.ok(files.includes(`${m[1]}.ts`) || files.includes(`${m[1]}.js`), `${f} imports missing module ${m[1]}.js`);
    }
  }
});
