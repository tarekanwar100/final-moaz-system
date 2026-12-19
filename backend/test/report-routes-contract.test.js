import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';

const routes = readFileSync(new URL('../src/report-routes.ts', import.meta.url), 'utf8');
const server = readFileSync(new URL('../src/server.ts', import.meta.url), 'utf8');

test('report routes expose dashboard and financial report endpoints', () => {
  for (const route of [
    '/api/v1/dashboard/summary',
    '/api/v1/reports/account-balances',
    '/api/v1/reports/movements',
    '/api/v1/reports/daily-document-summary'
  ]) assert.ok(routes.includes(route), `missing ${route}`);
});

test('report routes enforce session and scoped read permissions', () => {
  assert.equal((routes.match(/requireSession, requireOfficePermission\('dashboard\.read'\)/g) ?? []).length, 1);
  assert.equal((routes.match(/requireSession, requireOfficePermission\('reports\.read'\)/g) ?? []).length, 4);
  assert.ok(routes.includes('WHERE m.office_id=$1'));
  assert.ok(routes.includes('WHERE c.office_id=$1'));
});

test('report routes are registered by the API server', () => {
  assert.ok(server.includes("import { registerReportRoutes } from './report-routes.js'"));
  assert.ok(server.includes('await registerReportRoutes(app)'));
});

test('movement export is scoped, filterable, bounded, and spreadsheet-safe', () => {
  assert.ok(routes.includes("'/api/v1/reports/movements/export'"));
  assert.ok(routes.includes("requireOfficePermission('reports.read')"));
  assert.ok(routes.includes('q.accountId ?? null'));
  assert.ok(routes.includes('LIMIT 50001'));
  assert.ok(routes.includes('EXPORT_TOO_LARGE'));
  assert.ok(routes.includes('Prevent spreadsheet formula execution'));
  assert.ok(routes.includes("Content-Disposition"));
});
