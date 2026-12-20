> **إصدار المراجعة الحالي: v46.** راجع `FINAL_READINESS_REVIEW_V46_AR.md` و`V46_SECURITY_REPAIR_NOTES_AR.md`. هذه نسخة مرشحة لاختبار staging وليست معتمدة للعمليات المالية الحقيقية.

# Ma'Adh Exchange - الإصدار 45

التاريخ: 2026-12-19. هذا الملف هو المرجع الأول للمشروع: ما هو النظام، وكيف يُشغَّل، وكيف يُختبر، وأين توجد أدلة الإصدار.

## ما هو النظام

نظام داخلي لمكاتب الصرافة: حسابات الخزائن، والعمليات (صرف، وتحويلات بين المكاتب، وتحويلات العملاء)، والفواتير، وإغلاق اليوم، وتقارير الأرصدة، وإدارة المستخدمين والصلاحيات.

- الخلفية (backend): TypeScript على Node.js 22 أو أحدث، وتحفظ البيانات في PostgreSQL 16.
- الواجهة (frontend): صفحات HTML وJavaScript وCSS عادية، تُقدَّم من الخادم نفسه. ليست تطبيقا منفصلا.
- العملات المدعومة حاليا: الدينار التونسي TND والدولار الأمريكي USD مفعّلتان. الدينار الليبي LYD موجودة في كتالوج العملات (migration 002 بقيمة is_active = false) لكنها غير مفعّلة. الجنيه المصري EGP غير مدعوم في هذا الإصدار.
- حالة الإصدار للإنتاج: غير معتمد بعد. التفاصيل في RELEASE_VERIFICATION_REPORT_AR.md.

## هيكل المجلدات

| المسار | المحتوى |
|---|---|
| backend/ | كود الخادم بـ TypeScript، والهجرات، والاختبارات، وDockerfile |
| backend/src/ | الخادم والمسارات والمنطق المالي |
| backend/migrations/ | الهجرات من 001 إلى 012 (لا تُعدَّل بعد تطبيقها) |
| backend/test/ | اختبارات node:test، واختبار PostgreSQL، واختبارات الطرف للطرف في backend/test/e2e/ |
| qa-tests/ | اختبارات الجودة على مستوى المشروع |
| shared/ | ملفات مشتركة (منطق الترحيل المحاسبي) |
| ops/ | سكربتات النسخ الاحتياطي والاستعادة لـ PostgreSQL |
| docs/ | وثائق المعمارية والأمان والتشغيل |
| index.html, app.js, cloud-app.js, sw.js | الواجهة وخدمة العمل دون اتصال |
| version.json | رقم الإصدار (40) |
| test-evidence/, screenshots/, assets/ | أدلة الاختبار وصور وأيقونات. لا تدخل حزمة الإصدار كاملة |

## الملفات الخاصة بالإصدار 45

- RELEASE_INVENTORY_AR.md: جرد الملفات والمصادر.
- RELEASE_TEST_RESULTS_AR.md: نتائج الاختبارات الفعلية في هذه الجولة مع الأوامر.
- RELEASE_REPAIR_LOG_AR.md: سجل الإصلاحات R1 إلى R18 مع الاختبارات المرتبطة بكل إصلاح.
- RELEASE_DEPLOYMENT_GUIDE_AR.md: دليل النشر، والخطوات المختبرة وغير المختبرة.
- RELEASE_BACKUP_RESTORE_GUIDE_AR.md: دليل النسخ الاحتياطي والاستعادة.
- RELEASE_VERIFICATION_REPORT_AR.md: تقرير التحقق والقرار النهائي.
- FINAL_CHANGELOG_AR.md: ملخص التغييرات في الإصدار 45.

## أدلة التشغيل والإعداد

- docs/runbooks/RAILWAY_HOSTINGER_RUNBOOK_AR.md: دليل التشغيل على Railway وHostinger، وخطوات الإعداد الأول (BOOTSTRAP_SECRET) بعد الهجرات.
- docs/runbooks/SETUP_STATE_DIAGNOSTIC_AR.md: أداة تشخيص حالة الإعداد الأول (للقراءة فقط) وخطوات التحقيق اليدوي.
- docs/runbooks/FINANCIAL_RUNTIME_TESTS_AR.md: اختبارات التشغيل المالي (npm run test:financial-runtime) على قاعدة بيانات مؤقتة محلية.

## متغيرات البيئة (الأسماء فقط)

NODE_ENV، PORT، HOST، DATABASE_URL، DATABASE_SSL، LOG_LEVEL، STATIC_DIR، وBOOTSTRAP_SECRET (مؤقت لإنشاء أول مدير). القيم الحقيقية لا تُكتب في الملفات. ملف backend/.env.example يحتوي على أسماء وقيم وهمية فقط. التفاصيل في دليل النشر.

## كيف تُشغَّل

من مجلد backend:

1. `npm ci` لتثبيت الاعتماديات من ملف القفل.
2. `npm run build` لبناء الخادم في dist.
3. `npm run migrate` لتطبيق الهجرات على قاعدة PostgreSQL فارغة أو محدّثة. يلزم PostgreSQL 16.
4. `npm start` لتشغيل الخادم بعد ضبط متغيرات البيئة.
5. للتطوير: `npm run dev`.

التشغيل في الإنتاج يلزمه PostgreSQL مع SSL (DATABASE_SSL=true). الخادم يرفض التشغيل بـ NODE_ENV=production مع DATABASE_SSL=false. التشغيل المحلي للتجربة فقط يكون بـ DATABASE_SSL=false و NODE_ENV=development.

## كيف تُختبر

- فحص الأنواع والبناء: `npm run typecheck` و`npm run build` من مجلد backend.
- اختبارات الخادم: `npm test` من مجلد backend.
- اختبارات الجودة: `node --test qa-tests/*.test.js` من جذر المشروع.
- اختبار PostgreSQL: `npm run test:postgres` ويحتاج متغير TEST_DATABASE_URL لقاعدة اختبار معزولة (لا يقبل DATABASE_URL).
- اختبارات الإعداد الأول والتشخيص والتشغيل المالي: `npm run test:setup` و`npm run test:setup-state` و`npm run test:financial-runtime`. كل واحد يحتاج متغيراً خاصاً به، والتفاصيل في docs/runbooks/.
- اختبارات الطرف للطرف (E2E) تحتاج قاعدة اختبار ومتغيرات محددة لكل ملف، وتوجد في backend/test/e2e/. هذه الملفات قديمة ولا تعمل من هذا المستودع وحده.

## نتائج آخر جولة تحقق (2026-12-20، إصلاحات V47 المرحلة 1)

تعريف النطاق: "تشغيل" يعني أن الاختبار ينفّذ كود التطبيق أو يشغّل عملية حقيقية. "وحدة" يعني دالة نقية تُختبر مباشرة. "فحص نص المصدر" يعني أن الاختبار يقرأ ملفات الكود ويتحقق من محتواها دون تشغيلها.

- npm test (مجلد backend): 251 من 251 نجح، 0 فشل، ولا يوجد متخطى. الملفات 49: ستة منها تشغّل الكود فعلاً (csp-header-contract وsetup-first-run-contract وsetup-state-remote-guard وtrust-proxy-hops وtrust-proxy-rate-limit وtrust-proxy-global-limit)، واثنان يستوردان دوال نقية ويختبرانها مباشرة (financial-write-gate وfinancial-runtime-guard)، والباقي 41 ملفاً تقرأ نص ملفات الكود. التقسيم هنا بعدد الملفات، ولم يُحسب عدد الاختبارات لكل نوع على حدة.
- test:postgres (قاعدة مؤقتة مرحّلة): 12 من 12 فحص نجح، تشغيل.
- test:setup (قاعدة مؤقتة فارغة): 18 من 18 فحص نجح، تشغيل.
- test:financial-runtime (خوادم حقيقية على قاعدة مؤقتة تُحذف بعد الاختبار): 18 من 18 فحص نجح، تشغيل، ولا يوجد متخطى.
- test:setup-state (قاعدة مؤقتة، قراءة فقط): 23 من 23 فحص نجح، تشغيل، منها فحص نص مصدر واحد.
- qa-tests (node --test qa-tests/*.test.js): 133 من 133 نجح. لم يُصنَّف حسب النطاق في هذه الجولة.
- الواجهة: فحص الصياغة node --check لـ30 ملف JavaScript في assets/js وsw.js وshared: نجح كلها.
- Node 22.0 إلى 22.17 لم تُجرَّب في هذه الجولة، والجهاز يشغّل Node 22.23.4 فقط.

## جولة سابقة (2026-12-19، v46، قبل إصلاحات V47)

- الخادم: 169 من 169 اختبار نجح.
- الجودة (qa-tests): 130 من 130 نجح.
- PostgreSQL 16: 11 من 11 نجح.
- تسجيل الأستاذ المرحلة 2: 131 من 131 نجح.
- الحوالات بين المكاتب: 88 من 88 نجح.
- تخطيط الواجهة، شاشة الدخول: 3 من 3 نجح. جلسة المالك بعد الدخول لم تنجح في هذه الجولة (انظر RELEASE_TEST_RESULTS_AR.md).
- Docker وتشغيل الإنتاج مع SSL وTLS وCI: لم تُنفَّذ في هذه الجولة.

## النسخ الاحتياطي والاستعادة

سكربتات ops/backup-postgres.sh و ops/restore-postgres.sh. الاستعادة لا تعمل إلا على قاعدة فارغة، وتتطلب تأكيدا صريحا، وتتحقق من بصمة الملف قبل أي تغيير. التفاصيل في RELEASE_BACKUP_RESTORE_GUIDE_AR.md.

## ملاحظات مهمة

- الحقلان financialWritesEnabled وproductionApproval يبقيان false حتى يُكتب قرار الموافقة الرسمي.
- لا تُضاف عملة جديدة بدون قرار عمل مكتوب.
- الهجرات المطبقة لا تُحذف ولا تُعدَّل. أي تغيير في المخطط يكون بهجرة جديدة.
- لا تُرفع أسرار أو ملفات .env إلى المستودع.


## حالة الإصدار الحالي

الإصدار الحالي v46 مرشح لاختبار staging فقط، وليس معتمدًا للتشغيل المالي الحقيقي. راجع `FINAL_READINESS_REVIEW_V46_AR.md` قبل أي نشر.
