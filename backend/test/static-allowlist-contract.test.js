import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';

const server = readFileSync(new URL('../src/server.ts', import.meta.url), 'utf8');

test('static files are served from an explicit allowlist only', () => {
  assert.match(server, /PUBLIC_STATIC_PATHS/);
  assert.match(server, /PUBLIC_STATIC_PREFIXES = \['\/assets\/', '\/shared\/'\]/);
  assert.match(server, /pathname\.includes\('\\\\'\) \|\| pathname\.includes\('%'\)/);
  assert.ok(server.indexOf('isPublicStaticPath(request.url)') < server.indexOf('await app.register(fastifyStatic'),
    'allowlist hook must be installed before the static plugin');
});
