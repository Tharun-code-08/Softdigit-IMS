-- First-run onboarding stage per user (Google-first onboarding, PR 1 of 3).
-- The API guard (OnboardingAccessGuard) only serves the routes allowed for a
-- user's stage; DONE is normal access. Additive: no existing behaviour changes
-- for users who end up at DONE.

CREATE TYPE "OnboardingStage" AS ENUM ('PROFILE', 'COMPANY', 'PLAN', 'SECURITY', 'SETUP', 'DONE');

ALTER TABLE "users"
  ADD COLUMN "onboarding_stage" "OnboardingStage" NOT NULL DEFAULT 'DONE',
  ADD COLUMN "security_return_stage" "OnboardingStage";

-- Unfinished Google sign-ups (old flow: they cannot sign in until checkout
-- succeeds). Those that already have a workspace resume at plan selection;
-- the old flow created the user before the workspace, so those without one
-- resume at company details, which creates it.
UPDATE "users" u
SET "onboarding_stage" = 'PLAN'
WHERE u."onboarding_required" = true
  AND EXISTS (
    SELECT 1 FROM "shops" s
    WHERE s."id" = u."shop_id" AND s."company_id" IS NOT NULL
  );

UPDATE "users" u
SET "onboarding_stage" = 'COMPANY'
WHERE u."onboarding_required" = true
  AND u."onboarding_stage" = 'DONE';

-- Trial eligibility will be "trial_starts_at IS NULL". Make sure no company
-- that already had a trial or a paid plan can look eligible again. Excluded:
-- placeholder workspaces of unfinished Google sign-ups (TRIAL, SUSPENDED,
-- trial_ends_at at the epoch, never activated), which have not had a trial.
UPDATE "companies" c
SET "trial_starts_at" = COALESCE(c."trial_ends_at" - INTERVAL '7 days', c."created_at")
WHERE c."trial_starts_at" IS NULL
  AND (
    c."subscription_plan" <> 'TRIAL'
    OR c."paid_activated_at" IS NOT NULL
    OR c."trial_ends_at" IS NOT NULL
  )
  AND NOT (
    c."subscription_plan" = 'TRIAL'
    AND c."subscription_status" = 'SUSPENDED'
    AND c."paid_activated_at" IS NULL
    AND c."trial_ends_at" = TIMESTAMPTZ '1970-01-01 00:00:00+00'
  );
