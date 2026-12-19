'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const vm = require('node:vm');

function loadStore() {
  const context = {
    window: {}, navigator: { onLine: true }, console, Date, Math, Set, Object, Array,
    Number, String, Promise,
    U: { todayISO: () => '2026-12-31', addDays: (d) => d, fmtShortDate: (d) => d },
  };
  vm.createContext(context);
  vm.runInContext(fs.readFileSync(require.resolve('../assets/js/store.js'), 'utf8'), context);
  return context.window.Store;
}
function setup(Store) {
  Store.d.settings = { local_currency: 'TND', active_office_id: 'o1' };
  Store.d.offices = [{ id: 'o1', name: 'المكتب', local_currency: 'TND' }];
  Store.d.currencies = [
    { code: 'TND', decimals: 2, symbol: 'د.ت', name_ar: 'دينار تونسي' },
    { code: 'USD', decimals: 2, symbol: '$', name_ar: 'دولار', market_rate: 3.5 },
  ];
  Store.d.rates = [];
  Store.d.tx = [];
  Store.d.invoices = [];
  Store.d.accTransfers = [];
  Store.d.vaults = [];
  Store.d.banks = [];
}


test('rate lookup ignores all legacy automatic and seeded quotes until manual prices are saved', () => {
  const Store = loadStore(); setup(Store);
  Store.d.rates = [
    { code: 'USD', date: '2026-12-01', market: 3.4, buy: 3.3, sell: 3.5, source: 'api' },
    { code: 'USD', date: '2026-12-02', market: 3.2, buy: 3.1, sell: 3.3, source: 'seed' },
  ];
  const r = Store.rateFor('USD', '2026-12-31');
  assert.equal(r.buy, 0);
  assert.equal(r.sell, 0);
  assert.equal(r.source, 'none');
});

test('manual rate lookup is historical and does not fall forward', () => {
  const Store = loadStore(); setup(Store);
  Store.d.rates = [
    { code: 'USD', date: '2026-12-01', market: 3.1, buy: 3.0, sell: 3.2, source: 'manual' },
    { code: 'USD', date: '2026-12-20', market: 3.3, buy: 3.2, sell: 3.4, source: 'manual' },
  ];
  assert.equal(Store.rateFor('USD', '2026-12-10').buy, 3.0);
  assert.equal(Store.rateFor('USD', '2026-12-10').sell, 3.2);
  assert.equal(Store.rateFor('USD', '2026-11-30').buy, 0);
});

test('rates UI contains no online update and customer statements visibly print/export the ledger note', () => {
  const rates = fs.readFileSync(require.resolve('../assets/js/views-rates.js'), 'utf8');
  const statement = fs.readFileSync(require.resolve('../assets/js/views-customer.js'), 'utf8');
  assert.doesNotMatch(rates, /open\.er-api|btn-fetch|تحديث الأسعار من الإنترنت/);
  assert.match(rates, /سعر الشراء/);
  assert.match(rates, /سعر البيع/);
  assert.match(statement, /U\.esc\(e\.note \|\| '—'\)/);
  assert.match(statement, /'البيان'/);
});

test('receipt and payment spread use opposite signs and add recorded commission once', () => {
  const Store = loadStore(); setup(Store);
  Store.d.rates = [{ code: 'USD', date: '2026-12-10', market: 3.1, buy: 3.0, sell: 3.2, source: 'manual' }];
  const receipt = Store.txProfit({ currency: 'USD', business_date: '2026-12-10', amount_minor: 10000, rate: 3.0, type: 'receipt', commission_minor: 200 });
  const payment = Store.txProfit({ currency: 'USD', business_date: '2026-12-10', amount_minor: 10000, rate: 3.2, type: 'payment', commission_minor: 200 });
  assert.equal(receipt.spread, 2000);
  assert.equal(receipt.commission, 200);
  assert.equal(receipt.total, 2200);
  assert.equal(payment.spread, 2000);
  assert.equal(payment.total, 2200);
  assert.equal(receipt.missingManualRate, false);
});

test('historical profit never falls forward to a future rate or current currency market_rate', () => {
  const Store = loadStore(); setup(Store);
  Store.d.rates = [{ code: 'USD', date: '2026-12-20', market: 3.1, buy: 3.0, sell: 3.2, source: 'manual' }];
  const p = Store.txProfit({ currency: 'USD', business_date: '2026-12-10', amount_minor: 10000, rate: 3.0, type: 'receipt', commission_minor: 150 });
  assert.equal(p.spread, 0);
  assert.equal(p.commission, 150);
  assert.equal(p.total, 150);
  assert.equal(p.missingManualRate, true);
  assert.equal(p.manualRateDate, null);
});

test('profit report exposes missing historical market-rate count and still includes commission', () => {
  const Store = loadStore(); setup(Store);
  Store.d.rates = [{ code: 'USD', date: '2026-12-20', market: 3.1, buy: 3.0, sell: 3.2, source: 'manual' }];
  Store.d.tx = [{ id: 't1', currency: 'USD', business_date: '2026-12-10', amount_minor: 10000, rate: 3.0, type: 'receipt', commission_minor: 150 }];
  const report = Store.profitReport({ from: '2026-12-01', to: '2026-12-15' });
  assert.equal(report.totals.count, 1);
  assert.equal(report.totals.missing_manual_rate_count, 1);
  assert.equal(report.totals.spread, 0);
  assert.equal(report.totals.commission, 150);
  assert.equal(report.totals.profit, 150);
  assert.equal(report.rows[0].missing_manual_rate, true);
});

test('account-to-account transfer profit uses its stored reference FX and commission exactly once', () => {
  const Store = loadStore(); setup(Store);
  Store.d.accTransfers = [{ id: 'a1', business_date: '2026-12-10', commission_minor: 100, fx_minor: -250, amount_minor: 5000,
    from_customer_name: 'أ', to_customer_name: 'ب', from_currency: 'USD', to_currency: 'TND' }];
  const report = Store.profitReport({ from: '2026-12-01', to: '2026-12-31' });
  assert.equal(report.totals.commission, 100);
  assert.equal(report.totals.spread, -250);
  assert.equal(report.totals.profit, -150);
  assert.equal(report.rows[0].type, 'accxfer');
});

test('profit screen warns when historical market quotes are missing', () => {
  const view = fs.readFileSync(require.resolve('../assets/js/views-cash.js'), 'utf8');
  assert.match(view, /missing_manual_rate_count/);
  assert.match(view, /سعر تاريخي غير متاح/);
  assert.match(view, /لم نستخدم سعراً لاحقاً أو حالياً/);
});


test('exchange spread follows pay/take economic side for cash and balance settlement without double counting', () => {
  const Store = loadStore(); setup(Store);
  Store.d.rates = [{ code: 'USD', date: '2026-12-10', market: 3.1, buy: 3.0, sell: 3.2, source: 'manual' }];
  const Engine = require('../shared/posting-engine.js');
  const ctx = {
    local: 'TND', office_id: 'o1',
    currencies: [{ code: 'TND', decimals: 2 }, { code: 'USD', decimals: 2 }],
    vaults: [{ id: 'v-tn', currency: 'TND', name: 'خزنة دينار' }, { id: 'v-us', currency: 'USD', name: 'خزنة دولار' }],
    customers: [{ id: 'c1', name: 'عميل' }], banks: [],
  };
  const makeLegs = (direction, settlement) => {
    const buying = direction === 'buy';
    const payCurrency = buying ? 'USD' : 'TND';
    const takeCurrency = buying ? 'TND' : 'USD';
    const payType = settlement === 'cash' ? 'receipt' : 'payment';
    const takeType = settlement === 'cash' ? 'payment' : 'receipt';
    const make = (side, currency, type, id, amount, rate) => {
      const writes = Engine.createTransaction({
        type, amount_minor: amount, rate, commission_minor: 0,
        vault_id: currency === 'USD' ? 'v-us' : 'v-tn', source_kind: 'cash',
        settlement, settle_currency: currency, no_customer_ledger: settlement === 'cash',
        customer_id: 'c1', customer_name: 'عميل', date: '2026-12-10',
      }, ctx, { id, stamp: '2026-12-10T12:00:00Z', docNo: 'EX-1', seq: 1, ledgerId: id + '-l' });
      const row = writes.find((w) => w.store === 'transactions').record;
      Object.assign(row, { exchange_id: direction + '-' + settlement, exchange_side: side, exchange_dir: direction, exchange_no: 'EX-1' });
      return row;
    };
    return [
      make('pay', payCurrency, payType, direction + settlement + '-pay', 10000, buying ? 3.0 : 1),
      make('take', takeCurrency, takeType, direction + settlement + '-take', 10000, buying ? 1 : 3.2),
    ];
  };
  for (const direction of ['buy', 'sell']) {
    for (const settlement of ['cash', 'balance']) {
      const legs = makeLegs(direction, settlement);
      const foreign = legs.filter((x) => x.currency === 'USD');
      assert.equal(foreign.length, 1);
      const expectedSpread = 2000;
      assert.equal(Store.txProfit(foreign[0]).spread, expectedSpread,
        direction + ' / ' + settlement + ' should retain positive spread');
      assert.equal(legs.filter((x) => Store.txProfit(x).spread !== 0).length, 1,
        direction + ' / ' + settlement + ' must not count the local-currency leg');
      Store.d.tx = legs;
      const report = Store.profitReport({ from: '2026-12-10', to: '2026-12-10' });
      assert.equal(report.totals.spread, expectedSpread);
      assert.equal(report.totals.profit, expectedSpread);
      assert.equal(report.totals.count, 2, 'movement count remains leg-based and explicit');
    }
  }
});

test('invoice commission is included once for cash, bank, and credit invoices', () => {
  const Store = loadStore(); setup(Store);
  Store.d.invoices = ['cash', 'bank', 'credit'].map((settlement, index) => ({
    id: 'i' + index, settlement, business_date: '2026-12-10', commission_minor: 125,
    total_lyd_minor: 10000, customer_name: 'عميل', deleted: false,
    vault_id: settlement === 'cash' ? 'v1' : null,
    bank_id: settlement === 'bank' ? 'b1' : null,
  }));
  const report = Store.profitReport({ from: '2026-12-10', to: '2026-12-10' });
  assert.equal(report.rows.length, 3);
  assert.equal(report.totals.commission, 375);
  assert.equal(report.totals.spread, 0);
  assert.equal(report.totals.profit, 375);
});

test('customer account transfers preserve stored FX gain/loss against the manual midpoint and add commission once', () => {
  const Store = loadStore(); setup(Store);
  const Engine = require('../shared/posting-engine.js');
  const ctx = {
    local: 'TND', office_id: 'o1',
    currencies: [{ code: 'TND', decimals: 2 }, { code: 'USD', decimals: 2 }],
    vaults: [{ id: 'v-tn', currency: 'TND', name: 'خزنة دينار' }, { id: 'v-us', currency: 'USD', name: 'خزنة دولار' }],
    customers: [{ id: 'c1', name: 'عميل أول' }, { id: 'c2', name: 'عميل ثان' }],
    market_rates: { USD: 3.1, TND: 1 }, office_positions: { TND: 1000000 },
    balances: { 'c1|USD': 50000, 'c1|TND': 10000 },
  };
  const run = (rate, id) => {
    const writes = Engine.createCustomerTransfer({
      from_customer_id: 'c1', to_customer_id: 'c2', from_currency: 'USD', to_currency: 'TND',
      amount_minor: 10000, rate, commission_minor: 100, date: '2026-12-10',
    }, ctx, { id, stamp: '2026-12-10T12:00:00Z', docNo: id, seq: 1, ledgerIds: [id + '-1', id + '-2', id + '-3'] });
    return writes.find((w) => w.store === 'acc_transfers').record;
  };
  const gain = run(3.0, 'gain');
  const loss = run(3.2, 'loss');
  assert.equal(gain.fx_minor, 1000);
  assert.equal(loss.fx_minor, -1000);
  Store.d.accTransfers = [gain, loss];
  const report = Store.profitReport({ from: '2026-12-10', to: '2026-12-10' });
  assert.equal(report.totals.spread, 0);
  assert.equal(report.totals.commission, 200);
  assert.equal(report.totals.profit, 200);
  assert.equal(report.rows.find((r) => r.id === 'gain').profit, 1100);
  assert.equal(report.rows.find((r) => r.id === 'loss').profit, -900);
});
