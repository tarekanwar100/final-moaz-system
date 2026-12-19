-- Authentication hardening and least-privilege permission catalogue.
-- No default users/passwords are created by migrations.
ALTER TABLE auth_sessions
  ADD COLUMN csrf_token_hash bytea,
  ADD COLUMN idle_expires_at timestamptz,
  ADD COLUMN rotated_from_session_id uuid REFERENCES auth_sessions(id) ON DELETE SET NULL;

UPDATE auth_sessions
SET idle_expires_at = LEAST(expires_at, last_seen_at + interval '30 minutes')
WHERE idle_expires_at IS NULL;

ALTER TABLE auth_sessions
  ALTER COLUMN idle_expires_at SET NOT NULL,
  ADD CONSTRAINT auth_sessions_idle_before_absolute CHECK (idle_expires_at <= expires_at),
  ADD CONSTRAINT auth_sessions_csrf_hash_length CHECK (csrf_token_hash IS NULL OR octet_length(csrf_token_hash) = 32);

CREATE INDEX auth_sessions_expiry_idx ON auth_sessions(expires_at, idle_expires_at) WHERE revoked_at IS NULL;
CREATE INDEX user_office_roles_office_user_idx ON user_office_roles(office_id, user_id);

INSERT INTO permissions(code, description) VALUES
 ('dashboard.read', 'عرض لوحة المعلومات'),
 ('customers.read', 'عرض العملاء'),
 ('customers.write', 'إضافة وتعديل العملاء'),
 ('rates.read', 'عرض أسعار الصرف'),
 ('rates.write', 'إدارة أسعار الصرف'),
 ('invoices.read', 'عرض الفواتير'),
 ('invoices.create', 'إنشاء الفواتير'),
 ('transactions.read', 'عرض إيصالات القبض والصرف'),
 ('transactions.create', 'إنشاء إيصالات القبض والصرف'),
 ('vaults.read', 'عرض الخزائن والأرصدة'),
 ('vaults.transfer', 'التحويل بين الخزائن'),
 ('cash_closing.read', 'عرض إغلاقات اليوم'),
 ('cash_closing.close', 'إغلاق اليوم'),
 ('cash_closing.reopen', 'إعادة فتح اليوم'),
 ('banks.read', 'عرض الحسابات البنكية'),
 ('banks.transfer', 'تنفيذ التحويلات البنكية'),
 ('banks.reconcile', 'مطابقة كشوف الحسابات البنكية'),
 ('reports.read', 'عرض التقارير'),
 ('audit.read', 'عرض سجل المراجعة'),
 ('users.read', 'عرض المستخدمين'),
 ('users.manage', 'إدارة المستخدمين'),
 ('roles.manage', 'إدارة الأدوار والصلاحيات'),
 ('office.settings.manage', 'إدارة إعدادات المكتب')
ON CONFLICT (code) DO NOTHING;

INSERT INTO roles(code, name_ar) VALUES
 ('office_admin', 'مدير المكتب'),
 ('accountant', 'محاسب'),
 ('auditor', 'مراجع'),
 ('viewer', 'عرض فقط')
ON CONFLICT (code) DO NOTHING;

-- Conservative role defaults. Office administrators can manage office users,
-- but cannot grant role-management privileges through ordinary user management.
INSERT INTO role_permissions(role_id, permission_code)
SELECT r.id, p.code FROM roles r CROSS JOIN permissions p
WHERE r.code = 'office_admin'
  AND p.code NOT IN ('roles.manage')
ON CONFLICT DO NOTHING;

INSERT INTO role_permissions(role_id, permission_code)
SELECT r.id, p.code FROM roles r JOIN permissions p ON p.code IN (
 'dashboard.read','customers.read','customers.write','rates.read','invoices.read',
 'invoices.create','transactions.read','transactions.create','vaults.read',
 'vaults.transfer','cash_closing.read','cash_closing.close','banks.read',
 'banks.transfer','reports.read'
)
WHERE r.code = 'accountant'
ON CONFLICT DO NOTHING;

INSERT INTO role_permissions(role_id, permission_code)
SELECT r.id, p.code FROM roles r JOIN permissions p ON p.code IN (
 'dashboard.read','customers.read','rates.read','invoices.read','transactions.read',
 'vaults.read','cash_closing.read','banks.read','reports.read','audit.read'
)
WHERE r.code = 'auditor'
ON CONFLICT DO NOTHING;

INSERT INTO role_permissions(role_id, permission_code)
SELECT r.id, p.code FROM roles r JOIN permissions p ON p.code IN (
 'dashboard.read','customers.read','rates.read','invoices.read','transactions.read',
 'vaults.read','cash_closing.read','banks.read','reports.read'
)
WHERE r.code = 'viewer'
ON CONFLICT DO NOTHING;

-- Audit trail is append-only for the application role. Database owner/migration
-- role remains able to maintain schema during controlled maintenance windows.
CREATE OR REPLACE FUNCTION reject_audit_event_mutation() RETURNS trigger
LANGUAGE plpgsql AS $$
BEGIN
  RAISE EXCEPTION 'audit_events is append-only';
END;
$$;
CREATE TRIGGER audit_events_no_update_delete
BEFORE UPDATE OR DELETE ON audit_events
FOR EACH ROW EXECUTE FUNCTION reject_audit_event_mutation();
