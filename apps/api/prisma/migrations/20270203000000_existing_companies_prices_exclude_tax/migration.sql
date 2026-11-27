-- GST-inclusive (MRP) pricing (#643) applies to a company with no saved choice. Every company that
-- exists when this runs keeps prices before GST, as it billed until now: its choice is saved as
-- 'false'. Companies made afterwards take their onboarding answer, or MRP pricing when they give none.
-- A company that already saved a choice keeps it.
-- Backup: none needed (inserts setting rows only).
-- Rollback (switches those companies to GST-inclusive prices on their next documents; every row
-- this inserts has the same created_at, the time it ran):
--   DELETE FROM company_settings WHERE key = 'tax.pricesIncludeTax' AND value = 'false'
--     AND created_at = '<the one created_at these rows share>';
SELECT set_config('app.allow_unscoped_access', 'true', false);

INSERT INTO company_settings (id, company_id, key, value, created_at, updated_at)
SELECT gen_random_uuid(), c.id, 'tax.pricesIncludeTax', 'false', now(), now()
FROM companies c
ON CONFLICT (company_id, key) DO NOTHING;

SELECT set_config('app.allow_unscoped_access', '', false);
