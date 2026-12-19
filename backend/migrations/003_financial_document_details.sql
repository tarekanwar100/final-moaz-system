-- Domain tables mapped from Build 32 Store + shared/posting-engine.js.
-- Parent financial_documents owns numbering, lifecycle, office scope and idempotency.
-- Monetary values are integer minor units; FX rates are NUMERIC, never float.

CREATE TABLE invoice_details (
 office_id uuid NOT NULL, document_id uuid NOT NULL,
 settlement_method text NOT NULL CHECK (settlement_method IN ('cash','bank','credit')),
 vault_id uuid, bank_account_id uuid, customer_id uuid,
 customer_name_snapshot text NOT NULL DEFAULT '', customer_id_number_snapshot text NOT NULL DEFAULT '',
 commission_minor bigint NOT NULL DEFAULT 0 CHECK (commission_minor >= 0),
 total_local_minor bigint NOT NULL CHECK (total_local_minor > 0),
 reference_no text, reference_date date,
 bank_status text CHECK (bank_status IN ('pending','completed','returned')),
 note text NOT NULL DEFAULT '', PRIMARY KEY (office_id,document_id),
 FOREIGN KEY (office_id,document_id) REFERENCES financial_documents(office_id,id) ON DELETE RESTRICT,
 FOREIGN KEY (office_id,vault_id) REFERENCES vaults(office_id,id) ON DELETE RESTRICT,
 FOREIGN KEY (office_id,bank_account_id) REFERENCES bank_accounts(office_id,id) ON DELETE RESTRICT,
 FOREIGN KEY (office_id,customer_id) REFERENCES customers(office_id,id) ON DELETE RESTRICT,
 CHECK ((settlement_method='cash' AND vault_id IS NOT NULL AND bank_account_id IS NULL) OR
        (settlement_method='bank' AND bank_account_id IS NOT NULL AND vault_id IS NULL) OR
        (settlement_method='credit' AND vault_id IS NULL AND bank_account_id IS NULL AND customer_id IS NOT NULL))
);
CREATE TABLE invoice_lines (
 office_id uuid NOT NULL, invoice_id uuid NOT NULL, line_no integer NOT NULL CHECK(line_no>0),
 currency_code char(3) NOT NULL REFERENCES currencies(code), amount_minor bigint NOT NULL CHECK(amount_minor>0),
 currency_minor_unit smallint NOT NULL CHECK(currency_minor_unit BETWEEN 0 AND 6),
 rate_to_local numeric(24,10) NOT NULL CHECK(rate_to_local>0), local_amount_minor bigint NOT NULL CHECK(local_amount_minor>0),
 PRIMARY KEY(office_id,invoice_id,line_no),
 FOREIGN KEY(office_id,invoice_id) REFERENCES invoice_details(office_id,document_id) ON DELETE RESTRICT
);

CREATE TABLE receipt_payment_details (
 office_id uuid NOT NULL, document_id uuid NOT NULL,
 transaction_type text NOT NULL CHECK(transaction_type IN ('receipt','payment')),
 source_kind text NOT NULL CHECK(source_kind IN ('cash','bank')), vault_id uuid, bank_account_id uuid,
 currency_code char(3) NOT NULL REFERENCES currencies(code), amount_minor bigint NOT NULL CHECK(amount_minor>0),
 currency_minor_unit smallint NOT NULL CHECK(currency_minor_unit BETWEEN 0 AND 6),
 rate_to_local numeric(24,10) NOT NULL CHECK(rate_to_local>0), local_amount_minor bigint NOT NULL CHECK(local_amount_minor>0),
 commission_minor bigint NOT NULL DEFAULT 0 CHECK(commission_minor>=0), net_local_minor bigint NOT NULL CHECK(net_local_minor>0),
 settlement_method text NOT NULL CHECK(settlement_method IN ('cash','customer_balance')),
 settlement_currency_code char(3) REFERENCES currencies(code), settlement_amount_minor bigint NOT NULL DEFAULT 0 CHECK(settlement_amount_minor>=0),
 customer_id uuid, customer_name_snapshot text NOT NULL DEFAULT '', customer_id_number_snapshot text NOT NULL DEFAULT '',
 invoice_id uuid, bank_status text CHECK(bank_status IN ('pending','completed','returned')),
 reference_no text, reference_date date, override_negative boolean NOT NULL DEFAULT false,
 override_reason text NOT NULL DEFAULT '', note text NOT NULL DEFAULT '',
 PRIMARY KEY(office_id,document_id),
 FOREIGN KEY(office_id,document_id) REFERENCES financial_documents(office_id,id) ON DELETE RESTRICT,
 FOREIGN KEY(office_id,vault_id) REFERENCES vaults(office_id,id) ON DELETE RESTRICT,
 FOREIGN KEY(office_id,bank_account_id) REFERENCES bank_accounts(office_id,id) ON DELETE RESTRICT,
 FOREIGN KEY(office_id,customer_id) REFERENCES customers(office_id,id) ON DELETE RESTRICT,
 FOREIGN KEY(office_id,invoice_id) REFERENCES invoice_details(office_id,document_id) ON DELETE RESTRICT,
 CHECK((source_kind='cash' AND vault_id IS NOT NULL AND bank_account_id IS NULL) OR (source_kind='bank' AND bank_account_id IS NOT NULL AND vault_id IS NULL)),
 CHECK((settlement_method='cash' AND settlement_amount_minor=0) OR (settlement_method='customer_balance' AND customer_id IS NOT NULL AND settlement_amount_minor>0))
);
CREATE INDEX receipt_payment_invoice_idx ON receipt_payment_details(office_id,invoice_id) WHERE invoice_id IS NOT NULL;
CREATE INDEX receipt_payment_customer_idx ON receipt_payment_details(office_id,customer_id,document_id) WHERE customer_id IS NOT NULL;

CREATE TABLE vault_transfer_details (
 office_id uuid NOT NULL, document_id uuid NOT NULL, from_vault_id uuid NOT NULL, to_vault_id uuid NOT NULL,
 from_currency_code char(3) NOT NULL REFERENCES currencies(code), from_amount_minor bigint NOT NULL CHECK(from_amount_minor>0),
 to_currency_code char(3) NOT NULL REFERENCES currencies(code), to_amount_minor bigint NOT NULL CHECK(to_amount_minor>0),
 rate numeric(24,10) NOT NULL CHECK(rate>0), note text NOT NULL DEFAULT '', PRIMARY KEY(office_id,document_id),
 FOREIGN KEY(office_id,document_id) REFERENCES financial_documents(office_id,id) ON DELETE RESTRICT,
 FOREIGN KEY(office_id,from_vault_id) REFERENCES vaults(office_id,id) ON DELETE RESTRICT,
 FOREIGN KEY(office_id,to_vault_id) REFERENCES vaults(office_id,id) ON DELETE RESTRICT,
 CHECK(from_vault_id<>to_vault_id)
);

CREATE TABLE cash_closings (
 id uuid PRIMARY KEY DEFAULT gen_random_uuid(), office_id uuid NOT NULL REFERENCES offices(id) ON DELETE RESTRICT,
 business_date date NOT NULL, status text NOT NULL CHECK(status IN ('closed','reopened')),
 closed_by uuid NOT NULL REFERENCES app_users(id), closed_at timestamptz NOT NULL DEFAULT now(),
 reopened_by uuid REFERENCES app_users(id), reopened_at timestamptz, reopen_reason text,
 UNIQUE(office_id,id), CHECK((status='closed' AND reopened_at IS NULL) OR (status='reopened' AND reopened_at IS NOT NULL))
);
CREATE UNIQUE INDEX cash_closings_one_active_per_day_idx ON cash_closings(office_id,business_date) WHERE status='closed';
CREATE TABLE cash_closing_lines (
 office_id uuid NOT NULL, closing_id uuid NOT NULL, vault_id uuid NOT NULL,
 currency_code char(3) NOT NULL REFERENCES currencies(code), expected_minor bigint NOT NULL,
 counted_minor bigint NOT NULL, difference_minor bigint NOT NULL, note text NOT NULL DEFAULT '', signed_by text NOT NULL DEFAULT '',
 PRIMARY KEY(office_id,closing_id,vault_id),
 FOREIGN KEY(office_id,closing_id) REFERENCES cash_closings(office_id,id) ON DELETE RESTRICT,
 FOREIGN KEY(office_id,vault_id) REFERENCES vaults(office_id,id) ON DELETE RESTRICT,
 CHECK(difference_minor=counted_minor-expected_minor)
);
CREATE TABLE cash_closing_events (
 id bigserial PRIMARY KEY, office_id uuid NOT NULL, closing_id uuid NOT NULL,
 event_type text NOT NULL CHECK(event_type IN ('closed','reopened')), actor_user_id uuid NOT NULL REFERENCES app_users(id),
 reason text NOT NULL DEFAULT '', occurred_at timestamptz NOT NULL DEFAULT now(),
 FOREIGN KEY(office_id,closing_id) REFERENCES cash_closings(office_id,id) ON DELETE RESTRICT
);

-- Receiver-side office cash movement is posted only after explicit receipt confirmation.
CREATE TABLE inter_office_transfers (
 office_id uuid NOT NULL REFERENCES offices(id) ON DELETE RESTRICT, document_id uuid NOT NULL,
 from_office_id uuid NOT NULL REFERENCES offices(id) ON DELETE RESTRICT,
 to_office_id uuid NOT NULL REFERENCES offices(id) ON DELETE RESTRICT,
 transfer_kind text NOT NULL CHECK(transfer_kind IN ('cash','current_account')),
 currency_code char(3) NOT NULL REFERENCES currencies(code), amount_minor bigint NOT NULL CHECK(amount_minor>0),
 from_vault_id uuid, to_vault_id uuid,
 sender_status text NOT NULL CHECK(sender_status IN ('sent','returned','cancelled')),
 receiver_status text NOT NULL CHECK(receiver_status IN ('pending','received','returned')),
 business_date date NOT NULL, received_business_date date, reference_no text, note text NOT NULL DEFAULT '',
 return_reason text, status_log jsonb NOT NULL DEFAULT '[]'::jsonb, PRIMARY KEY(office_id,document_id),
 FOREIGN KEY(office_id,document_id) REFERENCES financial_documents(office_id,id) ON DELETE RESTRICT,
 FOREIGN KEY(office_id,from_vault_id) REFERENCES vaults(office_id,id) ON DELETE RESTRICT,
 FOREIGN KEY(to_office_id,to_vault_id) REFERENCES vaults(office_id,id) ON DELETE RESTRICT,
 CHECK(from_office_id=office_id), CHECK(from_office_id<>to_office_id), CHECK((transfer_kind='cash' AND from_vault_id IS NOT NULL) OR transfer_kind='current_account')
);
CREATE INDEX inter_office_transfers_pair_idx ON inter_office_transfers(from_office_id,to_office_id,currency_code,business_date);

CREATE TABLE bank_transfer_details (
 office_id uuid NOT NULL, document_id uuid NOT NULL,
 from_account_kind text NOT NULL CHECK(from_account_kind IN ('vault','bank')), from_vault_id uuid, from_bank_account_id uuid,
 to_account_kind text NOT NULL CHECK(to_account_kind IN ('vault','bank')), to_vault_id uuid, to_bank_account_id uuid,
 currency_code char(3) NOT NULL REFERENCES currencies(code), amount_minor bigint NOT NULL CHECK(amount_minor>0),
 business_date date NOT NULL, reference_no text, note text NOT NULL DEFAULT '', PRIMARY KEY(office_id,document_id),
 FOREIGN KEY(office_id,document_id) REFERENCES financial_documents(office_id,id) ON DELETE RESTRICT,
 FOREIGN KEY(office_id,from_vault_id) REFERENCES vaults(office_id,id) ON DELETE RESTRICT,
 FOREIGN KEY(office_id,from_bank_account_id) REFERENCES bank_accounts(office_id,id) ON DELETE RESTRICT,
 FOREIGN KEY(office_id,to_vault_id) REFERENCES vaults(office_id,id) ON DELETE RESTRICT,
 FOREIGN KEY(office_id,to_bank_account_id) REFERENCES bank_accounts(office_id,id) ON DELETE RESTRICT,
 CHECK((from_account_kind='vault' AND from_vault_id IS NOT NULL AND from_bank_account_id IS NULL) OR (from_account_kind='bank' AND from_bank_account_id IS NOT NULL AND from_vault_id IS NULL)),
 CHECK((to_account_kind='vault' AND to_vault_id IS NOT NULL AND to_bank_account_id IS NULL) OR (to_account_kind='bank' AND to_bank_account_id IS NOT NULL AND to_vault_id IS NULL))
);
CREATE TABLE bank_transfer_events (
 id bigserial PRIMARY KEY, office_id uuid NOT NULL, document_id uuid NOT NULL,
 event_type text NOT NULL CHECK(event_type IN ('created','confirmed','returned','cancelled','reversed')),
 actor_user_id uuid NOT NULL REFERENCES app_users(id), note text NOT NULL DEFAULT '', occurred_at timestamptz NOT NULL DEFAULT now(),
 FOREIGN KEY(office_id,document_id) REFERENCES bank_transfer_details(office_id,document_id) ON DELETE RESTRICT
);
CREATE TABLE bank_reconciliations (
 id uuid PRIMARY KEY DEFAULT gen_random_uuid(), office_id uuid NOT NULL REFERENCES offices(id) ON DELETE RESTRICT,
 bank_account_id uuid NOT NULL, statement_from date NOT NULL, statement_to date NOT NULL,
 opening_balance_minor bigint NOT NULL, closing_balance_minor bigint NOT NULL,
 status text NOT NULL CHECK(status IN ('draft','completed','cancelled')),
 created_by uuid NOT NULL REFERENCES app_users(id), created_at timestamptz NOT NULL DEFAULT now(), completed_at timestamptz,
 FOREIGN KEY(office_id,bank_account_id) REFERENCES bank_accounts(office_id,id) ON DELETE RESTRICT,
 CHECK(statement_to>=statement_from), UNIQUE(office_id,id)
);
CREATE TABLE bank_reconciliation_lines (
 office_id uuid NOT NULL, reconciliation_id uuid NOT NULL, line_no integer NOT NULL CHECK(line_no>0),
 transaction_document_id uuid, statement_date date NOT NULL, description text NOT NULL DEFAULT '',
 amount_minor bigint NOT NULL CHECK(amount_minor<>0), matched boolean NOT NULL DEFAULT false,
 PRIMARY KEY(office_id,reconciliation_id,line_no),
 FOREIGN KEY(office_id,reconciliation_id) REFERENCES bank_reconciliations(office_id,id) ON DELETE RESTRICT,
 FOREIGN KEY(office_id,transaction_document_id) REFERENCES financial_documents(office_id,id) ON DELETE RESTRICT
);
