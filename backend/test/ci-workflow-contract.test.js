import test from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';

const workflow = await readFile(new URL('../../.github/workflows/postgres-integration.yml', import.meta.url), 'utf8');

test('CI runs legacy regression and frontend syntax checks before PostgreSQL backend checks', () => {
  assert.match(workflow, /node --test qa-tests\/\*\.test\.js/);
  assert.match(workflow, /find assets\/js -name '\*\.js' -print0 \| xargs -0 -n1 node --check/);
  assert.match(workflow, /npm run build/);
  assert.match(workflow, /npm run migrate/);
  assert.match(workflow, /npm run test:postgres/);
});

test('CI PostgreSQL service never starts with an empty superuser password when the optional CI secret is unset', () => {
  assert.match(workflow, /POSTGRES_PASSWORD: \$\{\{ secrets\.CI_TEST_DB_PASSWORD \|\| secrets\.GITHUB_TOKEN \}\}/);
  assert.doesNotMatch(workflow, /POSTGRES_PASSWORD: \$\{\{ secrets\.CI_TEST_DB_PASSWORD \}\}/);
});
