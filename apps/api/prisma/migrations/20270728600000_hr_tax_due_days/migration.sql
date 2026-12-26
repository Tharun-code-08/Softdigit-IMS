-- HR: until when income tax that was taken from pay goes to the state: a day of the month after the payment, and for what is paid in
-- March a day of its own. The days of professional tax and of the welfare fund are there already. Idempotent.
--
-- Rollback: the server before this one runs on this schema and does not read the row, which stays.
SELECT set_config('app.hr_law_migration', 'true', false);
INSERT INTO "hr_law_values" ("state", "key", "valid_from", "value", "source", "checked_on") VALUES
  ('', 'INCOME_TAX_DUE', '2026-04-01', '{"day": 7, "march": "04-30"}', 'Income-tax Rules 2026', '2026-12-23')
ON CONFLICT ("state", "key", "valid_from") DO NOTHING;
SELECT set_config('app.hr_law_migration', '', false);
