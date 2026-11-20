-- Workspaces created by Google sign-up got a company code of WS-<uuid>, which nobody can
-- type in the mobile app's "Company code" field (it now chooses the workspace a sign-in
-- opens). Give each a short code: up to six letters of the company name plus characters
-- from its id, made unique if needed. Other codes are untouched.
SELECT set_config('app.allow_unscoped_access', 'true', false);

DO $$
DECLARE
  c RECORD;
  base TEXT;
  candidate TEXT;
  n INT;
BEGIN
  FOR c IN SELECT id, company_name FROM companies WHERE company_code ~ '^WS-[0-9a-fA-F-]{36}$' LOOP
    base := left(regexp_replace(upper(coalesce(c.company_name, '')), '[^A-Z0-9]', '', 'g'), 6);
    IF base = '' THEN base := 'ORG'; END IF;
    n := 0;
    LOOP
      candidate := base || upper(substr(md5(c.id::text || n::text), 1, 3));
      EXIT WHEN NOT EXISTS (SELECT 1 FROM companies WHERE company_code = candidate);
      n := n + 1;
    END LOOP;
    UPDATE companies SET company_code = candidate WHERE id = c.id;
  END LOOP;
END $$;
