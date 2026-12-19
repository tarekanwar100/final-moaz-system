# دليل ربط Hostinger + Railway (بعد تجهيز حسابات المشروع)

## قبل البدء
- الدومين يُدار في Hostinger وتكون DNS nameservers فعالة لدى Hostinger.
- Railway Hobby مفعّل على الحساب.
- لا ترسل كلمات مرور أو مفاتيح أو `DATABASE_URL` في المحادثة أو GitHub.
- لا تستخدم قاعدة إنتاج قبل تشغيل قاعدة staging منفصلة.

## إنشاء الخدمات في Railway
1. أنشئ Project باسم `MaAdh Exchange`.
2. أضف خدمة التطبيق من مستودع GitHub بعد تجهيز فرع Stage 18.
3. اجعل Dockerfile path هو `backend/Dockerfile` من جذر المستودع.
4. أضف PostgreSQL service منفصلة من Railway template.
5. اربط متغير `DATABASE_URL` من مرجع Railway الداخلي، لا تستخدم Public TCP proxy للتطبيق.
6. اضبط `NODE_ENV=production`, `HOST=0.0.0.0`, `PORT` حسب متغير Railway، و`DATABASE_SSL=false` للاتصال الخاص الداخلي فقط إذا كانت تعليمات Railway الحالية تؤكد ذلك.
7. اختبر `/healthz` و`/readyz` قبل ربط الدومين.
8. لا تفتح قاعدة PostgreSQL للعامة.

## ربط الدومين
1. من خدمة التطبيق في Railway افتح Settings ثم Networking ثم Custom Domain.
2. أضف اسم subdomain مخصصاً مثل `app.your-domain.tld`.
3. انسخ CNAME وTXT verification اللذين يعرضهما Railway حرفياً.
4. في Hostinger افتح Domains ثم DNS / Nameservers ثم DNS Records.
5. أضف CNAME باسم `app` وقيمته هدف Railway، وأضف TXT verification بالاسم والقيمة اللذين يعرضهما Railway.
6. انتظر حالة Verified وصدور TLS certificate. لا تفترض أن CNAME وحده يكفي.
7. اختبر HTTPS وتسجيل الدخول والكوكيز قبل مشاركة الرابط.

## تنبيه
لا تضف سجلات A ثابتة لعنوان IP متخيل. Railway لا يقدم IP ثابتاً لخدمة الويب في إعداد Custom Domain المعتاد. لا تغير MX أو سجلات البريد الحالية أثناء ربط التطبيق.

## النسخ الاحتياطي
على Hobby لا نفترض وجود نسخ مجدولة تلقائية. يجب إنشاء `pg_dump` مشفر ومجدول إلى مخزن منفصل عن Railway، مع تنبيه فشل، واحتفاظ متدرج، واختبار استعادة دوري. لا يكفي وجود نسخة على نفس Volume.
