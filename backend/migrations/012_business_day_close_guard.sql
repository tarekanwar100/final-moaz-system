-- Serialize every posted financial document against the office/day closing lock.
-- This is a database-level guard so no posting route can bypass a closed business day.
CREATE OR REPLACE FUNCTION enforce_open_business_day() RETURNS trigger
LANGUAGE plpgsql AS $$
DECLARE
  office_timezone text;
BEGIN
  IF NEW.status <> 'posted' THEN
    RETURN NEW;
  END IF;

  SELECT timezone INTO office_timezone
  FROM offices
  WHERE id = NEW.office_id AND is_active = true;

  IF office_timezone IS NULL THEN
    RAISE EXCEPTION 'office is unavailable for posting' USING ERRCODE = '23514';
  END IF;

  -- Shared transaction lock with cash-closing creation. The same key is used
  -- by the closing route; only one of posting/closing can pass this point first.
  PERFORM pg_advisory_xact_lock(
    hashtextextended('cash-closing:' || NEW.office_id::text || ':' || NEW.business_date::text, 0)
  );

  IF EXISTS (
    SELECT 1 FROM cash_closings c
    WHERE c.office_id = NEW.office_id
      AND c.business_date = NEW.business_date
      AND c.status = 'closed'
  ) THEN
    RAISE EXCEPTION 'business day is closed' USING ERRCODE = '55000';
  END IF;

  RETURN NEW;
END;
$$;

DROP TRIGGER IF EXISTS financial_documents_open_day_guard ON financial_documents;
CREATE TRIGGER financial_documents_open_day_guard
BEFORE INSERT OR UPDATE OF office_id, business_date, status ON financial_documents
FOR EACH ROW EXECUTE FUNCTION enforce_open_business_day();
