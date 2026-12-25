-- HR: rates and limits of the law, the same for every company. A new value is a new row with its first day, and only a
-- migration writes one: the application can read them and nothing more. Idempotent.
--
-- Rollback: none needed; an older release does not read the table.

CREATE TABLE IF NOT EXISTS "hr_law_values" (
    "id" UUID NOT NULL DEFAULT gen_random_uuid(),
    "state" VARCHAR(2) NOT NULL,
    "key" VARCHAR(40) NOT NULL,
    "valid_from" DATE NOT NULL,
    "value" JSONB NOT NULL,
    "source" VARCHAR(200) NOT NULL,
    "checked_on" DATE NOT NULL,
    CONSTRAINT "hr_law_values_pkey" PRIMARY KEY ("id")
);
CREATE UNIQUE INDEX IF NOT EXISTS "hr_law_values_state_key_valid_from_key" ON "hr_law_values"("state", "key", "valid_from");

ALTER TABLE "hr_law_values" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "hr_law_values" FORCE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS "rls_hr_law_values_read" ON "hr_law_values";
CREATE POLICY "rls_hr_law_values_read" ON "hr_law_values" FOR SELECT USING (true);
DROP POLICY IF EXISTS "rls_hr_law_values_migration" ON "hr_law_values";
CREATE POLICY "rls_hr_law_values_migration" ON "hr_law_values" FOR INSERT WITH CHECK (current_setting('app.hr_law_migration', true) = 'true');

SELECT set_config('app.hr_law_migration', 'true', false);
-- 'TN' is Tamil Nadu; without a state it is the law of all India. 1900-01-01: for every day that can come up here.
INSERT INTO "hr_law_values" ("state", "key", "valid_from", "value", "source", "checked_on") VALUES
  ('TN', 'LEAVE_EARNED', '1900-01-01', '{"days": 12, "afterMonths": 12}', 'Tamil Nadu Shops and Establishments Act 1947, s. 25', '2026-12-24'),
  ('TN', 'LEAVE_SICK', '1900-01-01', '{"days": 12}', 'Tamil Nadu Shops and Establishments Act 1947, s. 25', '2026-12-24'),
  ('TN', 'LEAVE_CASUAL', '1900-01-01', '{"days": 12}', 'Tamil Nadu Shops and Establishments Act 1947, s. 25', '2026-12-24'),
  ('TN', 'LEAVE_EARNED_LIMIT', '2018-11-14', '{"days": 45}', 'Tamil Nadu G.O. 162 of 14 November 2018', '2026-12-24'),
  ('', 'LEAVE_WORKED', '2025-11-21', '{"every": 20, "everyUnder18": 15, "after": 180}', 'Occupational Safety, Health and Working Conditions Code 2020, s. 32', '2026-12-24')
ON CONFLICT ("state", "key", "valid_from") DO NOTHING;
SELECT set_config('app.hr_law_migration', '', false);
