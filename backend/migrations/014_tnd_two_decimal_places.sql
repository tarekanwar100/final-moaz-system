-- V46 First-time Setup Recovery: TND uses two decimal minor units.
-- This is a forward-only metadata correction; it does not rescale stored balances.
-- Do not apply to any database until separately approved by the owner.
UPDATE currencies
SET minor_unit = 2
WHERE code = 'TND' AND minor_unit <> 2;
