# اكتشاف نموذج البيانات قبل ترحيل المجال

**المصدر:** `assets/js/db.js`, `assets/js/store.js`, `shared/posting-engine.js` في Build 32 Stage 17.

## مخازن IndexedDB الحالية

| IndexedDB store | المقصود الوظيفي الأولي | اتجاه SQL |
|---|---|---|
| settings | إعدادات المكتب والعملة المحلية والمكتب النشط | office settings منفصلة عن جلسة المستخدم |
| currencies | العملات | currencies |
| vaults | الخزائن والأرصدة الافتتاحية | vaults + account movements |
| customers | العملاء | customers |
| rates | أسعار الشراء والبيع | exchange_rates |
| transactions | قبض/صرف وصرف عملات | financial documents + movements |
| invoices | الفواتير | `financial_documents` + `invoice_details` + `invoice_lines` + إيصالات التسوية المرتبطة |
| transfers | تحويلات الخزائن | transfer documents + movements |
| cashcounts | عدّ النقد والإقفال | `cash_closings` + `cash_closing_lines` + `cash_closing_events` |
| ledger | حركة حساب العميل | customer account movements |
| banks | الحسابات البنكية | bank_accounts + movements |
| reconciliations | تسويات كشوف البنوك | bank reconciliations |
| acc_transfers | تحويلات حسابات العملاء | customer transfers + movements |
| office_transfers | تحويلات بين المكاتب | `inter_office_transfers` مع دورة إرسال/استلام منفصلة |
| offices | المكاتب | offices |
| users | المستخدمون المحليون | app_users + role memberships + sessions |
| audit | سجل التدقيق | audit_events append-only |
| bank_transfers | التحويلات البنكية | `bank_transfer_details` + `bank_transfer_events` + `account_movements` |
| swaps | مبادلات العملات | currency swaps + movements |
| sequences | عدادات أرقام المستندات | document_sequences with row locking |
| outbox | طابور مزامنة محلي | لا يرحل كحقيقة مالية؛ يستبدل بـ idempotency keys/events |
| snapshots | لقطات أرصدة | مشتقات قابلة لإعادة البناء وليست مصدر الحقيقة |
| meta | بيانات تشغيلية وترحيل | migration metadata محدودة |

## ملاحظات مثبتة من المصدر
- قاعدة IndexedDB اسمها `nakhil_exchange` وإصدارها 12.
- السجلات المالية مرتبطة بـ `office_id` في Store وتُفلتر على المكتب النشط.
- عملة المكتب المحلية قابلة للتحديد من إعدادات المكتب؛ المشروع أكد TND كعملة محلية وUSD كعملة أجنبية أساسية.
- يوجد منطق أرقام مستندات متسلسل ومعاملات IndexedDB ذرية؛ المقابل السحابي يجب أن يستخدم معاملات PostgreSQL وقفل تسلسل.
- لا ينبغي تحويل `outbox` أو `snapshots` إلى مصدر الحقيقة المركزي.

## ما تم تغطيته في Migration 003
- تفاصيل الفاتورة وأسطر العملات المتعددة والعمولات.
- إيصالات القبض/الصرف وحالات التحويل البنكي وربط تسوية الفاتورة.
- تحويلات الخزائن، إقفال اليوم والجرد، الحوالات بين المكاتب، والتحويلات البنكية ومطابقة الكشوف.
- راجع `FINANCIAL_DOMAIN_SCHEMA_V2_AR.md` لمعرفة حدود القيود التي تتطلب تحققاً داخل خدمة الترحيل.

## ما يحتاج جرداً إضافياً قبل migration مالية كاملة
يجب استخراج حقول كل record لكل نوع مستند، وكل مسار posting/reversal/settlement، بما فيها تفاصيل العملة المحلية/الأجنبية والعمولات وحالات التحويلات المعلقة. الخريطة أعلاه أولية وليست مواصفة ترحيل كاملة.
