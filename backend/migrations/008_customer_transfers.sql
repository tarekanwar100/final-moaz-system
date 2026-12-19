-- Batch 27: customer-to-customer account transfers migrated from the legacy
-- PostingEngine createCustomerTransfer contract.
CREATE TABLE customer_transfer_details (
  office_id uuid NOT NULL,
  document_id uuid NOT NULL,
  from_customer_id uuid NOT NULL,
  to_customer_id uuid NOT NULL,
  from_currency char(3) NOT NULL REFERENCES currencies(code),
  to_currency char(3) NOT NULL REFERENCES currencies(code),
  amount_minor bigint NOT NULL CHECK (amount_minor > 0),
  received_minor bigint NOT NULL CHECK (received_minor > 0),
  rate numeric(24,10) NOT NULL CHECK (rate > 0),
  commission_minor bigint NOT NULL DEFAULT 0 CHECK (commission_minor >= 0),
  commission_currency_code char(3) NOT NULL REFERENCES currencies(code),
  fx_reference_rate numeric(24,10) NOT NULL DEFAULT 1 CHECK (fx_reference_rate > 0),
  fx_difference_minor bigint NOT NULL DEFAULT 0,
  fx_override boolean NOT NULL DEFAULT false,
  fx_override_reason text NOT NULL DEFAULT '',
  override_negative boolean NOT NULL DEFAULT false,
  override_reason text NOT NULL DEFAULT '',
  note text NOT NULL DEFAULT '',
  PRIMARY KEY (office_id, document_id),
  FOREIGN KEY (office_id, document_id) REFERENCES financial_documents(office_id,id) ON DELETE RESTRICT,
  FOREIGN KEY (office_id, from_customer_id) REFERENCES customers(office_id,id) ON DELETE RESTRICT,
  FOREIGN KEY (office_id, to_customer_id) REFERENCES customers(office_id,id) ON DELETE RESTRICT,
  CHECK (from_customer_id <> to_customer_id),
  CHECK (override_negative = false OR length(trim(override_reason)) >= 5),
  CHECK (fx_override = false OR length(trim(fx_override_reason)) >= 5)
);
CREATE INDEX customer_transfer_from_idx ON customer_transfer_details(office_id,from_customer_id,document_id);
CREATE INDEX customer_transfer_to_idx ON customer_transfer_details(office_id,to_customer_id,document_id);

INSERT INTO permissions(code,description) VALUES
 ('customer_transfers.read','عرض حوالات العملاء بين الحسابات'),
 ('customer_transfers.create','إنشاء حوالات العملاء بين الحسابات')
ON CONFLICT(code) DO NOTHING;

INSERT INTO role_permissions(role_id,permission_code)
SELECT r.id,p.code FROM roles r JOIN permissions p
  ON p.code IN ('customer_transfers.read','customer_transfers.create')
WHERE r.code IN ('office_admin','accountant')
ON CONFLICT DO NOTHING;
