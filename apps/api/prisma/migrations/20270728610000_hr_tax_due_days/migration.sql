-- HR: until when taxes that were taken from pay go to the state. Income tax: a day of the month after the payment, and for what is paid
-- in March a day of its own. Professional tax in towns, when there was no pay in the month of the cut: so many days after the first pay
-- that follows. Its usual days and that of the welfare fund are there already. Idempotent.
--
-- Rollback: the server before this one runs on this schema and does not read the two rows, which stay.
SELECT set_config('app.hr_law_migration', 'true', false);
INSERT INTO "hr_law_values" ("state", "key", "valid_from", "value", "source", "checked_on") VALUES
  ('', 'INCOME_TAX_DUE', '2026-04-01', '{"day": 7, "march": "04-30"}', 'Income-tax Rules 2026', '2026-12-23'),
  ('TN', 'PT_LATE_CUT', '2023-04-12', '{"days": 15}', 'Tamil Nadu Urban Local Bodies Rules 2023', '2026-12-23')
ON CONFLICT ("state", "key", "valid_from") DO NOTHING;
SELECT set_config('app.hr_law_migration', '', false);
