-- Initial office currency catalog based on the currently confirmed project scope.
-- TND is the intended local currency; USD is the confirmed foreign currency.
-- LYD is retained as a supported legacy/operational currency until full data mapping is approved.
INSERT INTO currencies (code, name_ar, name_en, minor_unit, is_active)
VALUES
  ('TND', 'دينار تونسي', 'Tunisian Dinar', 3, true),
  ('USD', 'دولار أمريكي', 'US Dollar', 2, true),
  ('LYD', 'دينار ليبي', 'Libyan Dinar', 3, false)
ON CONFLICT (code) DO NOTHING;
