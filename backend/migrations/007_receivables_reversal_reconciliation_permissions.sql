-- Permissions and uniqueness rules for immutable reversals and bank reconciliation.
INSERT INTO permissions(code,description) VALUES
 ('transactions.reverse','عكس المستندات المالية بقيود تعويضية')
ON CONFLICT(code) DO NOTHING;

INSERT INTO role_permissions(role_id,permission_code)
SELECT r.id,p.code FROM roles r JOIN permissions p ON p.code='transactions.reverse'
WHERE r.code IN ('office_admin','accountant')
ON CONFLICT DO NOTHING;

-- A bank movement may be matched to one statement line only, preventing double reconciliation.
CREATE UNIQUE INDEX bank_reconciliation_document_once_idx
  ON bank_reconciliation_lines(office_id,transaction_document_id)
  WHERE transaction_document_id IS NOT NULL;

-- Accountants can perform bank statement reconciliation as part of their financial duties.
INSERT INTO role_permissions(role_id,permission_code)
SELECT r.id,p.code FROM roles r JOIN permissions p ON p.code='banks.reconcile'
WHERE r.code='accountant'
ON CONFLICT DO NOTHING;
