# واجهات العملاء — Backend API

كل المسارات تعمل داخل المكتب المحدد في `X-Office-Id` وتتطلب جلسة صالحة.

| Method | Path | Permission | Purpose |
|---|---|---|---|
| GET | `/api/v1/customers` | `customers.read` | قائمة العملاء والرصيد المستحق لكل عملة |
| GET | `/api/v1/customers/:customerId` | `customers.read` | بيانات العميل وأرصدته |
| GET | `/api/v1/customers/:customerId/statement` | `customers.read` | كشف حركات العميل |
| POST | `/api/v1/customers` | `customers.write` | إضافة عميل؛ يتطلب CSRF و`Idempotency-Key` |
| PATCH | `/api/v1/customers/:customerId` | `customers.write` | تحديث بيانات عميل نشط؛ يتطلب CSRF |
| POST | `/api/v1/customers/:customerId/deactivate` | `customers.write` | إيقاف العميل دون حذف تاريخه؛ يتطلب CSRF |

## قواعد مهمة

- كل قراءة وكتابة مقيدة بـ`office_id` المستخرج من سياق الجلسة والمكتب النشط.
- رصيد العميل مشتق من `account_movements` فقط؛ لا يتم تخزين رصيد قابل للتعديل في جدول العملاء.
- قيمة `balanceMinor` موجبة تعني مديونية على العميل، وفق اتجاه حركات حساب العميل في دفتر الأستاذ الحالي.
- إيقاف العميل لا يحذف بياناته أو حركاته السابقة، ويمنع استخدامه في فواتير آجلة جديدة عبر تحقق مسار الفاتورة.
- لا تتضمن هذه الدفعة بعدُ واجهة تحصيل مديونية العميل أو ربط التحصيل الجزئي بالفاتورة؛ هذا مسار مالي مستقل مطلوب استكماله.
