import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const here = path.dirname(fileURLToPath(import.meta.url));
const root = path.resolve(here, '../..');
const railway = JSON.parse(readFileSync(path.join(root, 'railway.json'), 'utf8'));
const docker = readFileSync(path.join(root, 'backend/Dockerfile'), 'utf8');
const server = readFileSync(path.join(root, 'backend/src/server.ts'), 'utf8');
const config = readFileSync(path.join(root, 'backend/src/config.ts'), 'utf8');

test('hosting and container health checks use the database-aware readiness endpoint', () => {
  assert.equal(railway.deploy.healthcheckPath, '/readyz');
  assert.match(docker, /HEALTHCHECK[\s\S]*\/readyz/);
  assert.match(server, /app\.get\('\/readyz'/);
  assert.match(server, /await checkDatabase\(\)/);
});

test('production refuses to start without database TLS', () => {
  assert.match(server, /NODE_ENV === 'production' && !config\.DATABASE_SSL/);
  assert.match(server, /DATABASE_SSL must be enabled in production/);
});

test('production writes remain explicitly disabled pending approval', () => {
  assert.match(server, /financialWritesEnabled: financialWritesAreEnabled/);
  assert.match(server, /productionApproval: config\.PRODUCTION_APPROVAL/);
});

test('static assets are served from configured static root and API misses remain JSON 404', () => {
  assert.match(server, /path\.resolve\(here, config\.STATIC_DIR\)/);
  assert.match(server, /request\.url\.startsWith\('\/api\/'\)/);
  assert.match(server, /code\(404\)\.send/);
});

test('runtime image contains built API, migrations, frontend and starts the production package', () => {
  assert.match(docker, /COPY --from=build \/app\/dist \.\/dist/);
  assert.match(docker, /COPY --from=build \/app\/migrations \.\/migrations/);
  assert.match(docker, /COPY assets \.\/public\/assets/);
  assert.match(docker, /CMD \["npm", "start"\]/);
});

test('PostgreSQL integration tests require an explicit test-only connection string', () => {
  const integration = readFileSync(path.join(here, 'postgres.integration.js'), 'utf8');
  assert.match(integration, /process\.env\.TEST_DATABASE_URL/);
  assert.doesNotMatch(integration, /process\.env\.TEST_DATABASE_URL\s*\|\|\s*process\.env\.DATABASE_URL/);
  assert.match(integration, /DATABASE_URL is intentionally not accepted/);
});

test('container runs as a non-root user and never copies local secret files into the image', () => {
  // Regression for release v40: the runtime image previously ran as root and the ignore list did not exclude .env files.
  assert.match(docker, /^USER node$/m);
  assert.match(docker, /HEALTHCHECK[\s\S]*\$\{PORT:-3000\}\/readyz/);
  const ignore = readFileSync(path.join(root, '.dockerignore'), 'utf8').split(/\r?\n/);
  assert.ok(ignore.includes('.env'), '.env must be excluded from the build context');
  assert.ok(ignore.includes('**/.env'), 'nested .env files must be excluded from the build context');
  assert.ok(ignore.includes('!.env.example'), 'the example file may stay in the build context');
});
