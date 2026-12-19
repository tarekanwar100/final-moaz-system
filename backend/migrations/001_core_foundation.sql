-- Ma'Adh Exchange: central cloud foundation (not yet a full accounting migration).
-- Amounts are integer minor units. Never use floating point for money.
CREATE EXTENSION IF NOT EXISTS citext;
CREATE EXTENSION IF NOT EXISTS pgcrypto;

CREATE TABLE IF NOT EXISTS schema_migrations (
  version text PRIMARY KEY,
  checksum_sha256 text NOT NULL,
  applied_at timestamptz NOT NULL DEFAULT now()
);

CREATE TABLE offices (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  code text NOT NULL UNIQUE,
  name text NOT NULL,
  local_currency_code char(3) NOT NULL,
  timezone text NOT NULL DEFAULT 'Africa/Cairo',
  is_active boolean NOT NULL DEFAULT true,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now()
);

CREATE TABLE currencies (
  code char(3) PRIMARY KEY,
  name_ar text NOT NULL,
  name_en text,
  minor_unit smallint NOT NULL CHECK (minor_unit BETWEEN 0 AND 6),
  is_active boolean NOT NULL DEFAULT true,
  created_at timestamptz NOT NULL DEFAULT now()
);
ALTER TABLE offices ADD CONSTRAINT offices_local_currency_fk FOREIGN KEY (local_currency_code) REFERENCES currencies(code) DEFERRABLE INITIALLY DEFERRED;

CREATE TABLE app_users (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  username citext NOT NULL UNIQUE,
  display_name text NOT NULL,
  password_hash text NOT NULL,
  is_active boolean NOT NULL DEFAULT true,
  must_change_password boolean NOT NULL DEFAULT true,
  failed_login_count integer NOT NULL DEFAULT 0 CHECK (failed_login_count >= 0),
  locked_until timestamptz,
  last_login_at timestamptz,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now()
);

CREATE TABLE roles (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  code text NOT NULL UNIQUE,
  name_ar text NOT NULL
);
CREATE TABLE permissions (
  code text PRIMARY KEY,
  description text NOT NULL
);
CREATE TABLE role_permissions (
  role_id uuid NOT NULL REFERENCES roles(id) ON DELETE CASCADE,
  permission_code text NOT NULL REFERENCES permissions(code) ON DELETE CASCADE,
  PRIMARY KEY (role_id, permission_code)
);
CREATE TABLE user_office_roles (
  user_id uuid NOT NULL REFERENCES app_users(id) ON DELETE CASCADE,
  office_id uuid NOT NULL REFERENCES offices(id) ON DELETE RESTRICT,
  role_id uuid NOT NULL REFERENCES roles(id) ON DELETE RESTRICT,
  PRIMARY KEY (user_id, office_id, role_id)
);

CREATE TABLE auth_sessions (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id uuid NOT NULL REFERENCES app_users(id) ON DELETE CASCADE,
  token_hash bytea NOT NULL UNIQUE,
  created_at timestamptz NOT NULL DEFAULT now(),
  last_seen_at timestamptz NOT NULL DEFAULT now(),
  expires_at timestamptz NOT NULL,
  revoked_at timestamptz,
  ip inet,
  user_agent text
);
CREATE INDEX auth_sessions_user_active_idx ON auth_sessions(user_id, expires_at) WHERE revoked_at IS NULL;

CREATE TABLE customers (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  office_id uuid NOT NULL REFERENCES offices(id) ON DELETE RESTRICT,
  customer_no text NOT NULL,
  name text NOT NULL,
  phone text,
  id_number text,
  notes text,
  is_active boolean NOT NULL DEFAULT true,
  created_by uuid REFERENCES app_users(id),
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  UNIQUE (office_id, id),
  UNIQUE (office_id, customer_no)
);
CREATE INDEX customers_name_search_idx ON customers(office_id, lower(name));

CREATE TABLE vaults (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  office_id uuid NOT NULL REFERENCES offices(id) ON DELETE RESTRICT,
  code text NOT NULL,
  name text NOT NULL,
  currency_code char(3) NOT NULL REFERENCES currencies(code),
  opening_balance_minor bigint NOT NULL DEFAULT 0,
  is_active boolean NOT NULL DEFAULT true,
  created_at timestamptz NOT NULL DEFAULT now(),
  UNIQUE (office_id, id),
  UNIQUE (office_id, code)
);
CREATE TABLE bank_accounts (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  office_id uuid NOT NULL REFERENCES offices(id) ON DELETE RESTRICT,
  code text NOT NULL,
  bank_name text NOT NULL,
  account_label text NOT NULL,
  currency_code char(3) NOT NULL REFERENCES currencies(code),
  is_active boolean NOT NULL DEFAULT true,
  created_at timestamptz NOT NULL DEFAULT now(),
  UNIQUE (office_id, id),
  UNIQUE (office_id, code)
);

CREATE TABLE document_sequences (
  office_id uuid NOT NULL REFERENCES offices(id) ON DELETE RESTRICT,
  document_type text NOT NULL,
  sequence_year smallint NOT NULL CHECK (sequence_year BETWEEN 2000 AND 2200),
  last_value bigint NOT NULL DEFAULT 0 CHECK (last_value >= 0),
  PRIMARY KEY (office_id, document_type, sequence_year)
);

CREATE TABLE financial_documents (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  office_id uuid NOT NULL REFERENCES offices(id) ON DELETE RESTRICT,
  document_type text NOT NULL,
  document_no text NOT NULL,
  business_date date NOT NULL,
  status text NOT NULL CHECK (status IN ('draft','posted','cancelled','reversed')),
  customer_id uuid,
  settlement_method text,
  description text,
  source_document_id uuid REFERENCES financial_documents(id) ON DELETE RESTRICT,
  idempotency_key text NOT NULL,
  created_by uuid NOT NULL REFERENCES app_users(id),
  created_at timestamptz NOT NULL DEFAULT now(),
  posted_at timestamptz,
  cancelled_at timestamptz,
  UNIQUE (office_id, id),
  UNIQUE (office_id, document_type, document_no),
  UNIQUE (office_id, idempotency_key),
  FOREIGN KEY (office_id, customer_id) REFERENCES customers(office_id, id)
);
CREATE INDEX financial_documents_date_idx ON financial_documents(office_id, business_date DESC);
CREATE INDEX financial_documents_customer_idx ON financial_documents(office_id, customer_id, business_date DESC);

-- Immutable, signed movements are the auditable source for balances.
-- Positive = increases the referenced account; negative = decreases it.
CREATE TABLE account_movements (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  office_id uuid NOT NULL REFERENCES offices(id) ON DELETE RESTRICT,
  document_id uuid NOT NULL,
  account_kind text NOT NULL CHECK (account_kind IN ('vault','bank','customer')),
  account_id uuid NOT NULL,
  currency_code char(3) NOT NULL REFERENCES currencies(code),
  amount_minor bigint NOT NULL CHECK (amount_minor <> 0),
  movement_kind text NOT NULL,
  effective_at timestamptz NOT NULL DEFAULT now(),
  created_at timestamptz NOT NULL DEFAULT now(),
  created_by uuid NOT NULL REFERENCES app_users(id),
  reversal_of uuid REFERENCES account_movements(id) ON DELETE RESTRICT,
  FOREIGN KEY (office_id, document_id) REFERENCES financial_documents(office_id, id),
  UNIQUE (office_id, id)
);
CREATE INDEX account_movements_account_idx ON account_movements(office_id, account_kind, account_id, currency_code, effective_at);
CREATE UNIQUE INDEX account_movements_single_reversal_idx ON account_movements(reversal_of) WHERE reversal_of IS NOT NULL;

CREATE TABLE exchange_rates (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  office_id uuid NOT NULL REFERENCES offices(id) ON DELETE RESTRICT,
  base_currency char(3) NOT NULL REFERENCES currencies(code),
  quote_currency char(3) NOT NULL REFERENCES currencies(code),
  buy_rate numeric(24,10) NOT NULL CHECK (buy_rate > 0),
  sell_rate numeric(24,10) NOT NULL CHECK (sell_rate > 0),
  effective_at timestamptz NOT NULL,
  created_by uuid NOT NULL REFERENCES app_users(id),
  created_at timestamptz NOT NULL DEFAULT now(),
  CHECK (base_currency <> quote_currency)
);
CREATE INDEX exchange_rates_lookup_idx ON exchange_rates(office_id, base_currency, quote_currency, effective_at DESC);

CREATE TABLE audit_events (
  id bigserial PRIMARY KEY,
  office_id uuid REFERENCES offices(id) ON DELETE RESTRICT,
  actor_user_id uuid REFERENCES app_users(id) ON DELETE SET NULL,
  action text NOT NULL,
  entity_type text NOT NULL,
  entity_id uuid,
  request_id text,
  before_data jsonb,
  after_data jsonb,
  ip inet,
  created_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX audit_events_office_time_idx ON audit_events(office_id, created_at DESC);

CREATE TABLE idempotency_keys (
  id bigserial PRIMARY KEY,
  office_id uuid NOT NULL REFERENCES offices(id) ON DELETE RESTRICT,
  actor_user_id uuid NOT NULL REFERENCES app_users(id) ON DELETE RESTRICT,
  idempotency_key text NOT NULL,
  request_hash bytea NOT NULL,
  response_status integer,
  response_body jsonb,
  created_at timestamptz NOT NULL DEFAULT now(),
  completed_at timestamptz,
  UNIQUE (office_id, actor_user_id, idempotency_key)
);
