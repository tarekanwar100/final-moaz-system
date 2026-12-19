-- Manual, per-line vault allocation for customer-credit invoices.
-- Rows are inserted in the same transaction as the invoice and its ledger movements.
CREATE TABLE invoice_vault_allocations (
  office_id uuid NOT NULL,
  invoice_id uuid NOT NULL,
  line_no integer NOT NULL CHECK (line_no > 0),
  vault_id uuid NOT NULL,
  currency_code char(3) NOT NULL REFERENCES currencies(code),
  amount_minor bigint NOT NULL CHECK (amount_minor > 0),
  created_at timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (office_id, invoice_id, line_no, vault_id),
  FOREIGN KEY (office_id, invoice_id, line_no)
    REFERENCES invoice_lines(office_id, invoice_id, line_no) ON DELETE RESTRICT,
  FOREIGN KEY (office_id, vault_id)
    REFERENCES vaults(office_id, id) ON DELETE RESTRICT
);

CREATE INDEX invoice_vault_allocations_vault_idx
  ON invoice_vault_allocations(office_id, vault_id, currency_code);

-- Allocations are part of the posted financial document's immutable detail.
CREATE TRIGGER invoice_vault_allocations_no_update_delete
BEFORE UPDATE OR DELETE ON invoice_vault_allocations
FOR EACH ROW EXECUTE FUNCTION reject_financial_history_mutation();
