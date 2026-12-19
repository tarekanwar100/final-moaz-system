-- Owner-approved default timezone for newly created offices.
-- Existing office timezone values are intentionally preserved.
ALTER TABLE offices
  ALTER COLUMN timezone SET DEFAULT 'Africa/Tripoli';
