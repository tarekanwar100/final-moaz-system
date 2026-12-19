-- Protect posted movement and workflow history from destructive edits.
-- Corrections must be represented by compensating/reversal records.
CREATE OR REPLACE FUNCTION reject_financial_history_mutation() RETURNS trigger
LANGUAGE plpgsql AS $$
BEGIN
  RAISE EXCEPTION '% is append-only; record a compensating event instead', TG_TABLE_NAME
    USING ERRCODE = '55000';
END;
$$;

CREATE TRIGGER account_movements_no_update_delete
BEFORE UPDATE OR DELETE ON account_movements
FOR EACH ROW EXECUTE FUNCTION reject_financial_history_mutation();

CREATE TRIGGER cash_closing_events_no_update_delete
BEFORE UPDATE OR DELETE ON cash_closing_events
FOR EACH ROW EXECUTE FUNCTION reject_financial_history_mutation();

CREATE TRIGGER bank_transfer_events_no_update_delete
BEFORE UPDATE OR DELETE ON bank_transfer_events
FOR EACH ROW EXECUTE FUNCTION reject_financial_history_mutation();

-- Audit rows are immutable, so deleting a user must not try to NULL its actor
-- reference (that would itself be an UPDATE rejected by the audit trigger).
-- Users are deactivated, not hard-deleted, in normal office administration.
ALTER TABLE audit_events
  DROP CONSTRAINT IF EXISTS audit_events_actor_user_id_fkey;
ALTER TABLE audit_events
  ADD CONSTRAINT audit_events_actor_user_id_fkey
  FOREIGN KEY (actor_user_id) REFERENCES app_users(id) ON DELETE RESTRICT;
