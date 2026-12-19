import test from 'node:test';
import assert from 'node:assert/strict';
import { financialWritesAreEnabled, isFinancialWriteRequest } from '../src/financial-write-gate.js';

test('financial writes require both explicit switches', () => {
  assert.equal(financialWritesAreEnabled(false, false), false);
  assert.equal(financialWritesAreEnabled(true, false), false);
  assert.equal(financialWritesAreEnabled(false, true), false);
  assert.equal(financialWritesAreEnabled(true, true), true);
});

test('cash, invoices, transfers and customer receipts are gated', () => {
  for (const [method, url] of [
    ['POST', '/api/v1/transactions/cash'],
    ['POST', '/api/v1/invoices'],
    ['POST', '/api/v1/transfers/vault'],
    ['POST', '/api/v1/transfers/bank'],
    ['POST', '/api/v1/customers/123/receipts'],
    ['POST', '/api/v1/inter-office-transfers/123/receive'],
    ['POST', '/api/v1/cash-closings'],
    ['PATCH', '/api/v1/office/settings']
  ]) assert.equal(isFinancialWriteRequest(method, url), true, `${method} ${url}`);
});

test('identity and customer master-data operations remain available', () => {
  for (const [method, url] of [
    ['POST', '/api/v1/auth/login'],
    ['POST', '/api/v1/auth/logout'],
    ['POST', '/api/v1/auth/change-password'],
    ['POST', '/api/v1/setup/bootstrap'],
    ['POST', '/api/v1/users'],
    ['POST', '/api/v1/users/123/deactivate'],
    ['POST', '/api/v1/customers'],
    ['PATCH', '/api/v1/customers/123'],
    ['POST', '/api/v1/customers/123/deactivate']
  ]) assert.equal(isFinancialWriteRequest(method, url), false, `${method} ${url}`);
});

test('reads and non-API routes are not gated', () => {
  assert.equal(isFinancialWriteRequest('GET', '/api/v1/transactions'), false);
  assert.equal(isFinancialWriteRequest('POST', '/healthz'), false);
  assert.equal(isFinancialWriteRequest('OPTIONS', '/api/v1/transactions/cash'), false);
});

test('unknown API mutations fail closed', () => {
  assert.equal(isFinancialWriteRequest('POST', '/api/v1/new-future-write-route'), true);
});
