import test from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
const here=path.dirname(fileURLToPath(import.meta.url));
const src=async name=>readFile(path.resolve(here,'../src',name),'utf8');
const migration=async name=>readFile(path.resolve(here,'../migrations',name),'utf8');
test('cash exchange route posts two vault legs and snapshots the exchange terms',async()=>{
 const s=await src('exchange-interoffice-routes.ts');
 assert.match(s,/\/api\/v1\/currency-exchanges/);
 assert.match(s,/currency_exchange_in/); assert.match(s,/currency_exchange_out/);
 assert.match(s,/EXCHANGE_AMOUNT_MISMATCH/); assert.match(s,/CROSS_RATE_NOT_SUPPORTED/);
 assert.match(s,/FOR UPDATE/); assert.match(s,/idempotency_keys/);
});
test('inter-office transfer requires explicit destination-office receipt and creates a separate receiver document',async()=>{
 const s=await src('exchange-interoffice-routes.ts');
 assert.match(s,/\/api\/v1\/inter-office-transfers/);
 assert.match(s,/\/receive/); assert.match(s,/receiver_document_id/);
 assert.match(s,/inter_office_transfer_out/); assert.match(s,/inter_office_transfer_in/);
 assert.match(s,/TARGET_OFFICE_ACCESS_REQUIRED/); assert.match(s,/TRANSFER_NOT_RECEIVABLE/);
});
test('migration stores exchange snapshots and receiver-side workflow history',async()=>{
 const sql=await migration('009_exchange_and_interoffice_workflows.sql');
 assert.match(sql,/CREATE TABLE currency_exchange_details/);
 assert.match(sql,/ALTER TABLE inter_office_transfers/);
 assert.match(sql,/CREATE TABLE inter_office_transfer_events/);
 assert.match(sql,/inter_office_transfers.receive/);
});

test('currency exchange supports legacy cash, balance and mixed settlement posting legs',async()=>{
 const s=await src('exchange-interoffice-routes.ts');
 const m=await migration('010_exchange_settlement_modes.sql');
 assert.match(s,/settlement: z\.enum\(\['cash','balance','mixed'\]\)/);
 assert.match(s,/currency_exchange_customer_out/);
 assert.match(s,/currency_exchange_customer_in/);
 assert.match(s,/settlement === 'mixed'/);
 assert.match(s,/EXCHANGE_DIRECTION_MISMATCH/);
 assert.match(s,/convertExchangeMinor/);
 assert.match(s,/fromCurrency !== localCurrency/);
 assert.match(m,/currency_exchange_settlement_accounts_check/);
});

test('inter-office cancellation requires physical cash return and posts a linked reversal',async()=>{
 const s=await src('exchange-interoffice-routes.ts');
 const m=await migration('010_exchange_settlement_modes.sql');
 assert.match(s,/cashReturned:z\.literal\(true\)/);
 assert.match(s,/inter_office_transfer_cancel_in/);
 assert.match(s,/reversal_of/);
 assert.match(s,/TRANSFER_NOT_CANCELLABLE/);
 assert.match(m,/inter_office_transfers\.cancel/);
});

test('inter-office return is a new reverse transfer and original closes only on receipt',async()=>{
 const s=await src('exchange-interoffice-routes.ts');
 const m=await migration('010_exchange_settlement_modes.sql');
 assert.match(s,/\/return/);
 assert.match(s,/return_transfer_document_id/);
 assert.match(s,/return_received/);
 assert.match(m,/inter_office_return_transfer_fk/);
});

test('exchange and inter-office read APIs are office scoped and permission gated',async()=>{
 const s=await src('exchange-interoffice-routes.ts');
 assert.match(s,/currency_exchange\.read/);
 assert.match(s,/inter_office_transfers\.read/);
 assert.match(s,/WHERE x\.office_id=\$1/);
 assert.match(s,/t\.from_office_id=\$2 OR t\.to_office_id=\$2/);
});
