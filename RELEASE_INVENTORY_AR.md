# ملاحظة تحديث - 2026-12-19 (المرحلة 4c)

الجرد أدناه كُتب في المرحلة 1 ويبقى كما هو للتاريخ. الأرقام المحدّثة بعد الإصلاحات:
- استخدام any في backend/src: 50 موضعا بالكلمة الكاملة، و16 بصيغة as any (وليس 57).
- استخدام innerHTML في assets/js: 56 موضعا (وليس 57).
- الهجرات من 001 إلى 012 مطابقة للنسخة v39 المدموجة (12 من 12). لم تُضَف هجرات جديدة في v40.
- بند CSP، وبند EGP، وبند customer-transfer-routes (سعر المرجع): الأخير أُصلح في R3، وCSP وEGP ما زالا مفتوحين.
- نسخة العمل لا تُشحن: node_modules وdist وملفات .env والسجلات وwork وtest-evidence تُستبعد من الزيب (R17).
- البنود المفتوحة الحالية في RELEASE_REPAIR_LOG_AR.md.

---

# جرد الإصدار - Ma'Adh Exchange (المرحلة 1)

تاريخ الجرد: 2026-12-18. المصادر الثلاثة تم فحصها بالهاش (sha256) دون فك ضغط الملفات الأصلية.

## المصادر

| الرمز | المصدر | عدد الملفات |
|---|---|---|
| A | الأرشيف من GitHub (v39 الأساسي) | 143 |
| B | أرشيف الدفعة 47 | 229 |
| M | الإصدار المدموج (يضيف MERGE_NOTES.md، ومحفوظ في سجل العمل الداخلي /workspace/agent/work/v40-worklog) | 230 |
| R | نسخة العمل v40-release (بدون node_modules) | 230 |

## أيهما أحدث

- الدفعة B هي الأحدث. تضيف 86 ملفا غير موجودة في A (وثائق الدفعات 26 إلى 44، وخدمات الخادم الجديدة، واختبارات جديدة، وملفات النسخ الاحتياطي والاستعادة).
- 28 ملفا مختلفا بين A وB، ومن أهمها: سير عمل CI، وملف الـ Dockerfile، وpackage.json للخلفية، وملفات server.ts، وinvoice-routes.ts، وread-routes.ts، وطبقة الواجهة (app.js وcloud-app.js وversion.js)، وsw.js، وrailway.json.
- الإصدار المدموج M يطابق نسخة العمل R تماما.

## قرارات الدمج (A إلى B) كما وردت في MERGE_NOTES.md (محفوظة في /workspace/agent/work/v40-worklog/MERGE_NOTES.md)

- الواجهة (app.js وcloud-app.js والأنماط): تؤخذ نسخة B.
- server.ts وinvoice-routes.ts وread-routes.ts: تؤخذ نسخة B، ثم تم التحقق من التجميع والاختبارات.
- postgres.integration.js وmigration-chain-contract: تؤخذ نسخة B.
- Dockerfile وCI وrailway.json: تؤخذ نسخة B (تم فحصها بدون تشغيل Docker لعدم توفره).
- ملفات الإصدار version.json وsw.js وversion.js: كلها تقول الإصدار 39 (انظر الفقرة التالية).
- report-routes.ts: إصلاح مدموج في M (إضافة نوع undefined للحقول الاختيارية from وto بسبب exactOptionalPropertyTypes). الفرق الوحيد بين B وM في الكود المصدري.
- ملفات dist الثلاثة (receivables-reversal-reconciliation-routes.js وreport-routes.js وserver.js) مختلفة بين B وM لأنها مخرجات بناء مختلفة، وسيتم إعادة بنائها من المصدر.

## تكرار وملفات زائدة

- qa-tests/package.json وshared/package.json متطابقان (`{"private": true, "type": "commonjs"}`).
- qa-tests/batch35-test-results.txt ملف نتائج قديم داخل مجلد الاختبارات.
- الوثائق تحتوي على إشارات قديمة ("Batch 23" و"Batch 29" و"version 30").
- نسخة العمل تحتوي على backend/node_modules وbackend/dist، ويجب استبعادهما من الحزمة النهائية (قرار المرحلة 4).

## فحص ثابت

- الهجرات من 001 إلى 012 متتالية، ولا يوجد DROP TABLE أو TRUNCATE أو DELETE FROM أو DROP COLUMN فيها.
- الاستيرادات النسبية المكسورة: 0. وحدات الخلفية غير المستخدمة: 0.
- استخدام النوع any في الخلفية: 57 موضعا في 10 ملفات (cash-closing-routes 4، customer-routes 4، customer-transfer-routes 9، exchange-interoffice-routes 9، office-asset-routes 6، operations-read-routes 4، rates-routes 1، read-routes 4، receivables-reversal-reconciliation-routes 4، report-routes 5). تحتاج مراجعة في المرحلة 2.
- لا يوجد eval ولا console.log ولا TODO أو FIXME في الخلفية. إعداد SSL الوحيد هو rejectUnauthorized: true في db.ts.
- استخدام innerHTML أو insertAdjacentHTML في الواجهة: 57 موضعا في assets/js. يحتاج مراجعة للهروب من النص (احتمال XSS) في المرحلة 3.
- الأرقام المالية: المبالغ تستخدم BigInt بوحدات أصغر (minor units). convertExchangeMinor يأخذ السعر كنص. الاستخدام الوحيد لـ Number في المسار المالي هو قراءة الحقل الوصفي للمرجع.

## عيوب مفتوحة من الجرد

1. customer-transfer-routes.ts (سطر تقريبا 141): حساب سعر المرجع fxReferenceRate يتم بقسمة عشرية بالأرقام الحقيقية (Number ثم toFixed(10)). المبالغ نفسها محسوبة بـ BigInt، لكن السعر المخزن مشتق من الفاصلة العائمة. يحتاج حسابا عشريا دقيقا وقرارا بشأن تغيير القيم المخزنة (لم يتغير شيء في هذه المرحلة).
2. العملة المصرية EGP غير موجودة في بيانات العملات المرجعية. migration 002 تزرع TND وUSD وLYD فقط. محاولة إنشاء خزنة EGP في تشغيل اختبار آخر رجعت 422. هذا قرار عمل يحتاج العميل (أي العملات يتم دعمها)، ولم يتم تغييره.
3. استخدام any (57) ومراجعة innerHTML (57).
4. قائمة الـ API بين الواجهة والخلفية لم تكتمل بسبب اختلاف أسماء المعاملات (:p مقابل :id). تحتاج إعادة تشغيل بأسماء موحدة.
5. مسار /api/v1/offices أعاد 404 دون تسجيل دخول في طلب واحد. لم يتم التحقيق فيه بعد، والمتوقع 401 للمسارات المحمية.
