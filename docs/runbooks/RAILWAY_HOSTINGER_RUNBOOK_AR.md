# Runbook: Hostinger + Railway Hobby

## 1) Railway
1. إنشاء Project مستقل باسم MaAdh Exchange.
2. إضافة خدمة التطبيق من GitHub بعد دفع فرع `stage18-cloud`.
3. Dockerfile path: `backend/Dockerfile`.
4. إضافة PostgreSQL service داخل نفس Railway project.
5. تعيين `DATABASE_URL` كمرجع متغير داخلي لخدمة PostgreSQL.
6. تعيين `NODE_ENV=production`, `HOST=0.0.0.0`, و`PORT` يمرره Railway.
7. ضبط `DATABASE_SSL` وفق طريقة الاتصال الداخلية التي تعرضها Railway؛ لا نضع credentials داخل المستودع.
8. تشغيل migrations بعد التأكد من backup للبيئة المستهدفة.
9. التأكد من `/healthz` و`/readyz`.

## 2) Hostinger DNS
1. إضافة Custom Domain من إعدادات خدمة Railway أولاً.
2. نسخ CNAME وTXT verification records حرفياً من Railway.
3. إدخال السجلات في Hostinger DNS Zone.
4. عدم حذف MX أو سجلات البريد الموجودة.
5. انتظار Verified وTLS ثم اختبار HTTPS.

## 3) أمان وتشغيل
- لا تشارك `DATABASE_URL`, Railway token, session secrets أو كلمات المرور.
- استخدم staging منفصل عن production.
- قاعدة البيانات لا تكون public إذا كان الاتصال الداخلي متاحاً.
- إعداد `pg_dump` مشفر إلى تخزين خارجي مستقل، وجدولة واختبار restore.
- راقب CPU/RAM/DB storage/egress والفاتورة؛ اضبط تنبيهات ميزانية.
- قبل الإطلاق: اختبر استعادة النسخة الاحتياطية، فقد الاتصال، restart، وعمليتين ماليتين متزامنتين.

## الإعداد الأولي الآمن لأول مكتب ومدير

1. لا تنشئ مستخدمًا افتراضيًا داخل ملفات SQL أو الشيفرة.
2. بعد إنشاء PostgreSQL وتشغيل migrations حتى `004_auth_permissions.sql`، أنشئ قيمة عشوائية قوية لا تقل عن 32 حرفًا وضعها مؤقتًا في متغير البيئة `BOOTSTRAP_SECRET`.
3. استدعِ `POST /api/v1/setup/bootstrap` من نفس نطاق التطبيق، مع إرسال السر في ترويسة `x-bootstrap-secret`، وبيانات المكتب والمدير الأول. العملة المحلية مضبوطة على TND وتوقيت المكتب Africa/Tripoli.
4. كلمة مرور المدير الأول يجب أن تكون 12 حرفًا على الأقل. لا تُرسلها في سجلات أو محادثات أو ملفات المشروع.
5. بعد نجاح الإعداد، احذف `BOOTSTRAP_SECRET` فورًا من متغيرات Railway وأعد تشغيل الخدمة. المسار لا يعمل دون السر، ويرفض أي محاولة بعد وجود مستخدم أو مكتب.
6. سجّل الدخول وغيّر كلمة المرور المؤقتة قبل استخدام أي وظيفة إدارية.
7. إدارة المستخدمين تتم من خلال صلاحيات المكتب: `GET /api/v1/users` و`POST /api/v1/users` و`POST /api/v1/users/:userId/deactivate`. الأدوار التي يمكن تعيينها عبر واجهة إدارة المكتب حاليًا هي accountant وauditor وviewer فقط؛ لا يمكن ترقية مستخدم إلى office_admin أو تعديل كتالوج الأدوار من هذا المسار.

**مهم:** هذه المسارات لم تُختبر بعد على PostgreSQL فعلي، ولا تعتبر جاهزة للنشر العام قبل نجاح TypeScript build، وتشغيل migrations، واختبارات التكامل والأمان على قاعدة اختبار.
