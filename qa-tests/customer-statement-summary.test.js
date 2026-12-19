'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');

test('customer statement clearly separates turnover from signed net movement and closing balance', () => {
  const source = fs.readFileSync(require.resolve('../assets/js/views-customer.js'), 'utf8');
  assert.match(source, /إجمالي التداول \(القبض \+ الصرف\) — ليس رصيداً/);
  assert.match(source, /صافي الحركة \(القبض − الصرف\)/);
  assert.match(source, /رصيد نهاية الفترة/);
  assert.match(source, /U\.fmtMoney\(net, dec\)/);
  assert.match(source, /U\.fmtMoney\(balance, dec\)/);
});
