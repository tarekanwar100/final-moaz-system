import test from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
const here = path.dirname(fileURLToPath(import.meta.url));
const sql = await readFile(path.resolve(here, '../migrations/003_financial_document_details.sql'), 'utf8');
const posting = await readFile(path.resolve(here, '../../shared/posting-engine.js'), 'utf8');
const store = await readFile(path.resolve(here, '../../assets/js/store.js'), 'utf8');
test('invoice lines preserve multi-currency amounts, rate and local total', () => {
 assert.match(sql,/CREATE TABLE invoice_details/); assert.match(sql,/CREATE TABLE invoice_lines/);
 assert.match(sql,/rate_to_local numeric\(24,10\)/); assert.match(sql,/total_local_minor bigint/);
 assert.match(posting,/lines, commission_minor: commission, total_lyd_minor: total/);
});
test('receipts preserve source, customer settlement, invoice link and pending bank status', () => {
 assert.match(sql,/CREATE TABLE receipt_payment_details/); assert.match(sql,/settlement_method IN \('cash','customer_balance'\)/);
 assert.match(sql,/bank_status text CHECK\(bank_status IN \('pending','completed','returned'\)\)/); assert.match(sql,/invoice_id uuid/);
 assert.match(posting,/bank_status: isBank \?/);
});
test('cash close stores expected and counted values plus reopen events', () => {
 assert.match(sql,/CREATE TABLE cash_closings/); assert.match(sql,/CREATE TABLE cash_closing_lines/);
 assert.match(sql,/difference_minor=counted_minor-expected_minor/); assert.match(sql,/CREATE TABLE cash_closing_events/);
 assert.match(store,/لا يمكن اعتماد الإغلاق قبل إدخال الجرد لكل الخزائن/);
});
test('inter-office transfer models sender and receiver workflow', () => {
 assert.match(sql,/CREATE TABLE inter_office_transfers/); assert.match(sql,/receiver_status text NOT NULL CHECK\(receiver_status IN \('pending','received','returned'\)\)/);
 assert.match(store,/to_status: 'received'/); assert.match(store,/to_status: 'returned'/);
});
test('bank transfers and bank statement reconciliation have dedicated detail tables', () => {
 assert.match(sql,/CREATE TABLE bank_transfer_details/); assert.match(sql,/CREATE TABLE bank_transfer_events/);
 assert.match(sql,/CREATE TABLE bank_reconciliations/); assert.match(sql,/CREATE TABLE bank_reconciliation_lines/);
});
test('domain rows are office-scoped and money uses integer minor units', () => {
 assert.match(sql,/office_id uuid NOT NULL/); assert.match(sql,/amount_minor bigint NOT NULL/);
 assert.match(sql,/FOREIGN KEY\(office_id,document_id\) REFERENCES financial_documents\(office_id,id\)/);
});
