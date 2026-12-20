-- V46 First-time Setup Recovery: TND uses two decimal minor units.
-- This migration intentionally refuses to reinterpret any existing financial data.
-- Apply only to a newly initialized database before the first office is bootstrapped.
DO $$
BEGIN
  IF EXISTS (SELECT 1 FROM offices)
     OR EXISTS (SELECT 1 FROM app_users)
     OR EXISTS (SELECT 1 FROM vaults) THEN
    RAISE EXCEPTION 'TND precision migration blocked: office, user, or vault data already exists; reconcile data before changing precision';
  END IF;
  UPDATE currencies SET minor_unit = 2 WHERE code = 'TND' AND minor_unit <> 2;
END $$;
