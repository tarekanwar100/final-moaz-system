-- Restore legacy cash / balance / mixed settlement choices in the centralized API.
-- Existing rows remain cash-settled and retain their two vault references.
ALTER TABLE currency_exchange_details
  ALTER COLUMN pay_vault_id DROP NOT NULL,
  ALTER COLUMN take_vault_id DROP NOT NULL,
  ADD COLUMN settlement text NOT NULL DEFAULT 'cash'
    CHECK (settlement IN ('cash','balance','mixed'));

ALTER TABLE currency_exchange_details
  ADD CONSTRAINT currency_exchange_settlement_accounts_check CHECK (
    (settlement = 'cash' AND pay_vault_id IS NOT NULL AND take_vault_id IS NOT NULL)
    OR (settlement = 'balance' AND pay_vault_id IS NULL AND take_vault_id IS NULL)
    OR (settlement = 'mixed' AND pay_vault_id IS NOT NULL AND take_vault_id IS NULL)
  );

INSERT INTO permissions(code,description) VALUES
 ('currency_exchange.read','عرض عمليات بيع وشراء العملات'),
 ('inter_office_transfers.cancel','إلغاء تحويل مرسل قبل استلام المكتب الآخر بعد إعادة النقد فعلياً')
ON CONFLICT(code) DO NOTHING;

INSERT INTO role_permissions(role_id,permission_code)
SELECT r.id,p.code FROM roles r CROSS JOIN permissions p
WHERE r.code IN ('office_admin','accountant')
  AND p.code IN ('currency_exchange.read','inter_office_transfers.cancel')
ON CONFLICT DO NOTHING;


-- Link a return transfer initiated by the receiving office back to the original transfer.
ALTER TABLE inter_office_transfers
  ADD COLUMN return_transfer_office_id uuid,
  ADD COLUMN return_transfer_document_id uuid,
  ADD CONSTRAINT inter_office_return_transfer_pair_check CHECK (
    (return_transfer_office_id IS NULL AND return_transfer_document_id IS NULL)
    OR (return_transfer_office_id IS NOT NULL AND return_transfer_document_id IS NOT NULL)
  ),
  ADD CONSTRAINT inter_office_return_transfer_fk
    FOREIGN KEY (return_transfer_office_id, return_transfer_document_id)
    REFERENCES inter_office_transfers(office_id, document_id) ON DELETE RESTRICT;
CREATE UNIQUE INDEX inter_office_return_transfer_unique
  ON inter_office_transfers(return_transfer_office_id, return_transfer_document_id)
  WHERE return_transfer_document_id IS NOT NULL;
