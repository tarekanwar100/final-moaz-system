-- Batch 27: cash currency exchange and explicit inter-office cash receipt workflow.
-- Amounts remain integer minor units; exchange rates are immutable snapshots.
CREATE TABLE currency_exchange_details (
  office_id uuid NOT NULL,
  document_id uuid NOT NULL,
  direction text NOT NULL CHECK (direction IN ('buy','sell')),
  customer_id uuid NOT NULL,
  pay_currency char(3) NOT NULL REFERENCES currencies(code),
  take_currency char(3) NOT NULL REFERENCES currencies(code),
  pay_vault_id uuid NOT NULL,
  take_vault_id uuid NOT NULL,
  pay_amount_minor bigint NOT NULL CHECK (pay_amount_minor > 0),
  take_amount_minor bigint NOT NULL CHECK (take_amount_minor > 0),
  rate numeric(24,10) NOT NULL CHECK (rate > 0),
  note text NOT NULL DEFAULT '',
  PRIMARY KEY (office_id, document_id),
  FOREIGN KEY (office_id, document_id) REFERENCES financial_documents(office_id,id) ON DELETE RESTRICT,
  FOREIGN KEY (office_id, customer_id) REFERENCES customers(office_id,id) ON DELETE RESTRICT,
  FOREIGN KEY (office_id, pay_vault_id) REFERENCES vaults(office_id,id) ON DELETE RESTRICT,
  FOREIGN KEY (office_id, take_vault_id) REFERENCES vaults(office_id,id) ON DELETE RESTRICT,
  CHECK (pay_currency <> take_currency),
  CHECK (pay_vault_id <> take_vault_id)
);

-- One sender document is created when dispatched; a separate receiver document
-- is created only after the destination office explicitly confirms receipt.
ALTER TABLE inter_office_transfers
  ADD COLUMN receiver_document_id uuid,
  ADD COLUMN received_by uuid REFERENCES app_users(id),
  ADD COLUMN received_at timestamptz;
ALTER TABLE inter_office_transfers
  ADD CONSTRAINT inter_office_receiver_document_fk
  FOREIGN KEY (to_office_id, receiver_document_id)
  REFERENCES financial_documents(office_id,id) ON DELETE RESTRICT;
CREATE UNIQUE INDEX inter_office_receiver_document_unique
  ON inter_office_transfers(to_office_id, receiver_document_id)
  WHERE receiver_document_id IS NOT NULL;

CREATE TABLE inter_office_transfer_events (
  id bigserial PRIMARY KEY,
  from_office_id uuid NOT NULL,
  document_id uuid NOT NULL,
  actor_user_id uuid NOT NULL REFERENCES app_users(id),
  event_type text NOT NULL CHECK (event_type IN ('sent','received','returned','cancelled')),
  note text NOT NULL DEFAULT '',
  occurred_at timestamptz NOT NULL DEFAULT now(),
  FOREIGN KEY (from_office_id,document_id)
    REFERENCES inter_office_transfers(office_id,document_id) ON DELETE RESTRICT
);

INSERT INTO permissions(code,description) VALUES
 ('currency_exchange.create','تسجيل بيع وشراء العملات نقداً'),
 ('currency_exchange.read','عرض عمليات بيع وشراء العملات'),
 ('inter_office_transfers.send','إرسال تحويل نقدي إلى مكتب آخر'),
 ('inter_office_transfers.receive','استلام تحويل نقدي من مكتب آخر'),
 ('inter_office_transfers.read','عرض التحويلات بين المكاتب')
ON CONFLICT(code) DO NOTHING;
INSERT INTO role_permissions(role_id,permission_code)
SELECT r.id,p.code FROM roles r CROSS JOIN permissions p
WHERE r.code IN ('office_admin','accountant')
  AND p.code IN ('currency_exchange.create','currency_exchange.read','inter_office_transfers.send','inter_office_transfers.receive','inter_office_transfers.read')
ON CONFLICT DO NOTHING;

CREATE TRIGGER inter_office_transfer_events_no_update_delete
BEFORE UPDATE OR DELETE ON inter_office_transfer_events
FOR EACH ROW EXECUTE FUNCTION reject_financial_history_mutation();
