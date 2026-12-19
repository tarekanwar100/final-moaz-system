/* seed.js — إعداد أول مرة فقط: العملات وأسعار بداية. لا توجد أي بيانات تجريبية:
   الخزاين والعملاء والمستندات تبدأ فارغة، ويُنشئها صاحب المكتب بنفسه. */
window.Seed = (function () {
  const CURRENCIES = [
    { code: 'TND', name_ar: 'دينار تونسي', symbol: 'د.ت', decimals: 2, is_local: true, sort: 0, words: { one: 'دينار تونسي', sub: 'مليم' } },
    { code: 'LYD', name_ar: 'دينار ليبي', symbol: 'د.ل', decimals: 2, sort: 12, words: { one: 'دينار ليبي', sub: 'درهم' } },
    { code: 'USD', name_ar: 'دولار أمريكي', symbol: '$', decimals: 2, sort: 1, words: { one: 'دولار أمريكي', sub: 'سنت' } },
    { code: 'EUR', name_ar: 'يورو', symbol: '€', decimals: 2, sort: 2, words: { one: 'يورو', sub: 'سنت' } },
    { code: 'AED', name_ar: 'درهم إماراتي', symbol: 'د.إ', decimals: 2, sort: 3, words: { one: 'درهم إماراتي', sub: 'فلس' } },
    { code: 'SAR', name_ar: 'ريال سعودي', symbol: 'ر.س', decimals: 2, sort: 4, words: { one: 'ريال سعودي', sub: 'هللة' } },
    { code: 'KWD', name_ar: 'دينار كويتي', symbol: 'د.ك', decimals: 3, sort: 5, words: { one: 'دينار كويتي', sub: 'فلس' } },
    { code: 'QAR', name_ar: 'ريال قطري', symbol: 'ر.ق', decimals: 2, sort: 6, words: { one: 'ريال قطري', sub: 'درهم' } },
    { code: 'BHD', name_ar: 'دينار بحريني', symbol: 'د.ب', decimals: 3, sort: 7, words: { one: 'دينار بحريني', sub: 'فلس' } },
    { code: 'OMR', name_ar: 'ريال عماني', symbol: 'ر.ع', decimals: 3, sort: 8, words: { one: 'ريال عماني', sub: 'بيسة' } },
    { code: 'JOD', name_ar: 'دينار أردني', symbol: 'د.أ', decimals: 3, sort: 9, words: { one: 'دينار أردني', sub: 'قرش' } },
    { code: 'IQD', name_ar: 'دينار عراقي', symbol: 'د.ع', decimals: 0, sort: 10, words: { one: 'دينار عراقي', sub: 'فلس' } },
    { code: 'TRY', name_ar: 'ليرة تركية', symbol: '₺', decimals: 2, sort: 11, words: { one: 'ليرة تركية', sub: 'قرش' } },
    { code: 'DZD', name_ar: 'دينار جزائري', symbol: 'د.ج', decimals: 2, sort: 13, words: { one: 'دينار جزائري', sub: 'سنتيم' } },
    { code: 'MAD', name_ar: 'درهم مغربي', symbol: 'د.م', decimals: 2, sort: 14, words: { one: 'درهم مغربي', sub: 'سنتيم' } },
    { code: 'EGP', name_ar: 'جنيه مصري', symbol: 'ج.م', decimals: 2, sort: 15, words: { one: 'جنيه مصري', sub: 'قرش' } },
  ];
  /* لا توجد أسعار افتراضية أو مرجعية؛ يحدد المحاسب السعرين يدوياً بعد التهيئة. */
  const LOCAL_CODE = (CURRENCIES.find((c) => c.is_local) || CURRENCIES[0]).code;

  async function ensureCurrencies(localCode) {
    const local = localCode || LOCAL_CODE;
    const updates = [];
    for (const c of CURRENCIES) {
      const existing = Store.d.currencies.find((row) => row.code === c.code);
      if (existing) {
        if (!!existing.is_local !== (c.code === local) || (c.code === local && Number(existing.market_rate) !== 1) || (c.code !== local && (Number(existing.margin_buy_pct || 0) !== 0 || Number(existing.margin_sell_pct || 0) !== 0))) {
          updates.push(Object.assign({}, existing, {
            is_local: c.code === local,
            market_rate: c.code === local ? 1 : null, margin_buy_pct: 0, margin_sell_pct: 0,
            updated_at: U.nowIso(),
          }));
        }
        continue;
      }
      await DB.put('currencies', Object.assign({
        id: U.uid(), margin_buy_pct: 0, margin_sell_pct: 0, override_enabled: false,
        override_buy: null, override_sell: null, market_rate: c.code === local ? 1 : null,
        rate_updated_at: null, active: true, demo: false, created_at: U.nowIso(), updated_at: U.nowIso(),
        deleted: false, device_id: Store.deviceId,
      }, c, { is_local: c.code === local }));
    }
    if (updates.length) await DB.putMany('currencies', updates);
    await Store.reload();
  }

  /* لا تُنشأ أسعار أجنبية تلقائية. يجب إدخال سعري الشراء والبيع من المحاسب. */
  async function seedRates(localCode) {
    const local = localCode || LOCAL_CODE;
    for (const c of Store.d.currencies) {
      c.is_local = c.code === local;
      if (c.code === local) {
        c.market_rate = 1;
        c.rate_updated_at = null;
      } else {
        c.market_rate = null;
        c.margin_buy_pct = 0;
        c.margin_sell_pct = 0;
      }
    }
    if (Store.d.currencies.length) await DB.putMany('currencies', Store.d.currencies);
    await Store.saveSettings({ rates_updated_at: null });
    await Store.reload();
  }

  /* الإعداد الأول: عملات فقط + العملة المحلية. لا أسعار تلقائية ولا خزاين أو عملاء أو مستندات. */
  async function bootstrap(localCode) {
    const local = localCode || LOCAL_CODE;
    await Store.saveSettings({ local_currency: local, demo_loaded: false });
    await Store.ensureOffices();
    const off = Store.office();
    if (off && off.local_currency !== local) await Store.setOfficeLocalCurrency(off.id, local);
    await ensureCurrencies(local);
    await seedRates(local);
    await Store.reload();
  }

  return { CURRENCIES, ensureCurrencies, seedRates, bootstrap };
})();
