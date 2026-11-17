-- Google-first onboarding: Google -> optional "about you" -> plan -> trial or payment.
-- Onboarding is now driven by users.onboarding_stage (PROFILE -> PLAN -> DONE) under the
-- OnboardingAccessGuard, instead of the onboarding_required hard block.

CREATE TYPE "SignupPurpose" AS ENUM ('SIGNUP', 'LOGIN', 'LINK', 'INVITE');
CREATE TYPE "PhoneVerificationPurpose" AS ENUM ('TRIAL');

ALTER TABLE "signup_intents"
  ADD COLUMN "purpose" "SignupPurpose" NOT NULL DEFAULT 'SIGNUP',
  ADD COLUMN "invite_id" UUID,
  ADD COLUMN "attribution" JSONB;

-- Existing login-only intents keep their meaning.
UPDATE "signup_intents" SET "purpose" = 'LOGIN' WHERE "login_only" = true;

-- The sign-in method of each session, so refresh applies the same security policy
-- (Google sessions do not force authenticator enrollment; password sessions do).
ALTER TABLE "sessions" ADD COLUMN "auth_method" VARCHAR(20) NOT NULL DEFAULT 'password';

ALTER TABLE "user_consents" ADD COLUMN "marketing_opt_in" BOOLEAN NOT NULL DEFAULT false;

CREATE TABLE "signup_surveys" (
    "id" UUID NOT NULL,
    "user_id" UUID NOT NULL,
    "job_role" VARCHAR(40),
    "business_size" VARCHAR(20),
    "source" VARCHAR(40),
    "source_other" VARCHAR(120),
    "attribution" JSONB,
    "skipped_at" TIMESTAMPTZ(6),
    "created_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMPTZ(6) NOT NULL,
    CONSTRAINT "signup_surveys_pkey" PRIMARY KEY ("id")
);
CREATE UNIQUE INDEX "signup_surveys_user_id_key" ON "signup_surveys"("user_id");
ALTER TABLE "signup_surveys" ADD CONSTRAINT "signup_surveys_user_id_fkey"
  FOREIGN KEY ("user_id") REFERENCES "users"("id") ON DELETE CASCADE ON UPDATE CASCADE;

CREATE TABLE "phone_verifications" (
    "id" UUID NOT NULL,
    "user_id" UUID NOT NULL,
    "phone_e164" VARCHAR(20) NOT NULL,
    "purpose" "PhoneVerificationPurpose" NOT NULL,
    "provider" VARCHAR(20) NOT NULL,
    "code_hash" TEXT,
    "provider_ref" TEXT,
    "attempts" INTEGER NOT NULL DEFAULT 0,
    "sent_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "expires_at" TIMESTAMPTZ(6) NOT NULL,
    "verified_at" TIMESTAMPTZ(6),
    CONSTRAINT "phone_verifications_pkey" PRIMARY KEY ("id")
);
CREATE INDEX "phone_verifications_user_id_purpose_sent_at_idx" ON "phone_verifications"("user_id", "purpose", "sent_at");
CREATE INDEX "phone_verifications_phone_e164_sent_at_idx" ON "phone_verifications"("phone_e164", "sent_at");
ALTER TABLE "phone_verifications" ADD CONSTRAINT "phone_verifications_user_id_fkey"
  FOREIGN KEY ("user_id") REFERENCES "users"("id") ON DELETE CASCADE ON UPDATE CASCADE;

CREATE TABLE "trial_claims" (
    "id" UUID NOT NULL,
    "phone_e164" VARCHAR(20) NOT NULL,
    "user_id" UUID NOT NULL,
    "company_id" UUID NOT NULL,
    "claimed_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    CONSTRAINT "trial_claims_pkey" PRIMARY KEY ("id")
);
CREATE UNIQUE INDEX "trial_claims_phone_e164_key" ON "trial_claims"("phone_e164");
CREATE UNIQUE INDEX "trial_claims_user_id_key" ON "trial_claims"("user_id");
CREATE UNIQUE INDEX "trial_claims_company_id_key" ON "trial_claims"("company_id");
ALTER TABLE "trial_claims" ADD CONSTRAINT "trial_claims_user_id_fkey"
  FOREIGN KEY ("user_id") REFERENCES "users"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
ALTER TABLE "trial_claims" ADD CONSTRAINT "trial_claims_company_id_fkey"
  FOREIGN KEY ("company_id") REFERENCES "companies"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- Platform data, like signup_intents: written before any company exists and only by the
-- onboarding flow, which runs with system access. Fail-closed for tenants (#238).
ALTER TABLE "signup_surveys" ENABLE ROW LEVEL SECURITY;
CREATE POLICY rls_signup_surveys_platform ON "signup_surveys"
  USING (current_setting('app.allow_unscoped_access', true) = 'true')
  WITH CHECK (current_setting('app.allow_unscoped_access', true) = 'true');
ALTER TABLE "signup_surveys" FORCE ROW LEVEL SECURITY;

ALTER TABLE "phone_verifications" ENABLE ROW LEVEL SECURITY;
CREATE POLICY rls_phone_verifications_platform ON "phone_verifications"
  USING (current_setting('app.allow_unscoped_access', true) = 'true')
  WITH CHECK (current_setting('app.allow_unscoped_access', true) = 'true');
ALTER TABLE "phone_verifications" FORCE ROW LEVEL SECURITY;

ALTER TABLE "trial_claims" ENABLE ROW LEVEL SECURITY;
CREATE POLICY rls_trial_claims_platform ON "trial_claims"
  USING (current_setting('app.allow_unscoped_access', true) = 'true')
  WITH CHECK (current_setting('app.allow_unscoped_access', true) = 'true');
ALTER TABLE "trial_claims" FORCE ROW LEVEL SECURITY;

-- Unfinished Google sign-ups move to the stage model. Only rows with
-- onboarding_required = true change; every other user (active, paid, invited, password)
-- keeps its stage. The workspace is now created when a plan is chosen, so COMPANY
-- becomes PLAN (a placeholder workspace, if any, is reused at checkout).
UPDATE "users"
SET "onboarding_stage" = 'PLAN', "onboarding_required" = false
WHERE "onboarding_required" = true
  AND "onboarding_stage" IN ('PROFILE', 'COMPANY', 'PLAN');
