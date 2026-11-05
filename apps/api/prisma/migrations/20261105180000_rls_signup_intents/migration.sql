-- Google onboarding sessions (#276) are platform data: a row exists before its
-- company does, holds OAuth and payment state, and is only ever used by the
-- public onboarding flow, the billing webhook and the payment checks, which run
-- with system access. No tenant reads them, so the policy allows system access
-- only (fail-closed like the other RLS tables, #238).
ALTER TABLE "signup_intents" ENABLE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS rls_signup_intents_platform ON "signup_intents";
CREATE POLICY rls_signup_intents_platform ON "signup_intents"
  USING (current_setting('app.allow_unscoped_access', true) = 'true')
  WITH CHECK (current_setting('app.allow_unscoped_access', true) = 'true');
ALTER TABLE "signup_intents" FORCE ROW LEVEL SECURITY;
