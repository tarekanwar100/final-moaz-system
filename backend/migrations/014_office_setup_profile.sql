-- Office profile fields captured by the first-time setup. All columns are nullable and additive:
-- existing offices keep NULL until an owner fills them in, and no existing row is rewritten.
ALTER TABLE offices
  ADD COLUMN phone text,
  ADD COLUMN commercial_registration text,
  ADD COLUMN address text;

ALTER TABLE offices
  ADD CONSTRAINT offices_phone_format CHECK (phone IS NULL OR phone ~ '^\+?[0-9 ()-]{6,24}$'),
  ADD CONSTRAINT offices_commercial_registration_length CHECK (commercial_registration IS NULL OR char_length(commercial_registration) BETWEEN 1 AND 60),
  ADD CONSTRAINT offices_address_length CHECK (address IS NULL OR char_length(address) BETWEEN 1 AND 200);
