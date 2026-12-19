-- Office asset master-data management. Opening balances are immutable after creation.
ALTER TABLE bank_accounts
  ADD COLUMN opening_balance_minor bigint NOT NULL DEFAULT 0;

ALTER TABLE vaults
  ADD COLUMN updated_at timestamptz NOT NULL DEFAULT now();
ALTER TABLE bank_accounts
  ADD COLUMN updated_at timestamptz NOT NULL DEFAULT now();

INSERT INTO permissions(code, description) VALUES
 ('vaults.manage', 'إدارة بيانات الخزائن وإنشاؤها وإيقافها'),
 ('banks.manage', 'إدارة بيانات الحسابات البنكية وإنشاؤها وإيقافها')
ON CONFLICT (code) DO NOTHING;

INSERT INTO role_permissions(role_id, permission_code)
SELECT r.id, p.code
FROM roles r CROSS JOIN permissions p
WHERE r.code = 'office_admin' AND p.code IN ('vaults.manage','banks.manage')
ON CONFLICT DO NOTHING;
