# API Contract v1 — المسارات المقترحة

Base path: `/api/v1`

## عامة
| Method | Path | الغرض |
|---|---|---|
| GET | `/healthz` | حياة العملية فقط، لا يكشف تفاصيل داخلية |
| GET | `/readyz` | جاهزية قاعدة البيانات |
| GET | `/api/v1/meta` | إصدار API ونسخة schema العامة |

## المصادقة (تُنفذ لاحقاً)
| Method | Path | الغرض |
|---|---|---|
| POST | `/api/v1/auth/login` | اسم مستخدم + كلمة مرور؛ يصدر session cookie |
| POST | `/api/v1/auth/logout` | إلغاء الجلسة |
| GET | `/api/v1/auth/me` | المستخدم والمكاتب والصلاحيات المسموحة |
| POST | `/api/v1/auth/change-password` | تغيير كلمة المرور |

## المكاتب والبيانات المرجعية
- `GET /api/v1/offices` — المكاتب التي يحق للمستخدم الوصول إليها فقط.
- `GET /api/v1/currencies` — العملات النشطة.
- `GET /api/v1/vaults` — خزائن المكتب المحدد.
- `GET /api/v1/banks` — حسابات المكتب البنكية.
- `GET /api/v1/customers?query=&cursor=` — بحث عملاء مع pagination.

## أوامر مالية (كلها POST وتتطلب Idempotency-Key)
- `POST /api/v1/transactions` — قبض/صرف.
- `POST /api/v1/exchanges` — عملية بيع/شراء عملة من منظور العميل.
- `POST /api/v1/invoices` — إنشاء/ترحيل فاتورة وفق settlement policy.
- `POST /api/v1/invoices/:id/collections` — تحصيل جزئي أو كامل.
- `POST /api/v1/documents/:id/reversals` — مستند عكسي، لا حذف.
- `POST /api/v1/vault-transfers` — تحويل بين خزائن.
- `POST /api/v1/bank-transfers` — تحويل بنكي/تسوية.
- `POST /api/v1/day-closures` — إقفال يوم المكتب.

## قواعد الطلبات والاستجابات
- جميع الأرقام المالية في طلبات الـAPI العادية minor-unit integers (مثال: 1250500 بوحدات صغرى لـ 1250.500 دينار تونسي TND، لأن TND له 3 منازل عشرية). الأسعار decimal strings.
- الاستثناء الموثّق: حقل `initialVaultOpeningBalance` في `POST /api/v1/setup/bootstrap` يُرسل كنص عشري بوحدة العملة الكبرى (major unit)، مثل "1250.500" لـ 1250.500 TND، ويُحوَّل إلى minor-unit داخل الخادم حسب `minor_unit` للعملة المحلية. عدد المنازل المسموح به يتبع العملة (TND: 3 منازل، USD: 2 منازل).
- `businessDate` بصيغة `YYYY-MM-DD`، والتوقيت `ISO-8601` مع timezone.
- كل رد خطأ بالشكل `{ error: { code, message, requestId } }`.
- `409 IDEMPOTENCY_CONFLICT` إذا أعيد المفتاح نفسه مع body مختلف.
- `409 BALANCE_CHANGED` أو `409 DAY_CLOSED` عند فشل شرط مالي متزامن.
- `422 VALIDATION_ERROR` للبيانات غير الصالحة.
- لا يقبل العميل `createdBy`, `postedAt`, `status=posted`, أو `officeId` كقيمة موثوقة.
- office scope يأتي من الجلسة/العضوية بعد اختيار مكتب مصرح به.

## ترتيب التنفيذ
1. login/session/me + صلاحيات office scope.
2. بيانات مرجعية (currencies, offices, vaults, customers).
3. عملية قبض/صرف واحدة end-to-end مع idempotency وaudit.
4. صرف/شراء العملات بأرجل متعددة العملات.
5. فواتير وتحصيل وعكس.
6. تحويلات وإقفال يوم وتقارير.

لا تفتح مسارات مالية قبل المصادقة والتحقق من صلاحيات المكتب واختبارات التزامن.
