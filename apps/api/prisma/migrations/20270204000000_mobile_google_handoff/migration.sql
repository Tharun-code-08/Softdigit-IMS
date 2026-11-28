-- Phone app "Continue with Google" (mobile roadmap A8): the phone starts the round trip, the
-- browser tab opens a single-use begin link, and after Google answers the tab hands a one-time
-- code back to the app. Additive and nullable: the web flow leaves every column empty.
-- Backup: not needed (new empty columns). Rollback: drop the columns and indexes below.
ALTER TABLE "signup_intents"
  ADD COLUMN "app_device_id" TEXT,
  ADD COLUMN "app_code_challenge" TEXT,
  ADD COLUMN "app_return_url" TEXT,
  ADD COLUMN "app_begin_token_hash" TEXT,
  ADD COLUMN "app_begin_expires_at" TIMESTAMPTZ(6),
  ADD COLUMN "app_code_hash" TEXT,
  ADD COLUMN "app_code_expires_at" TIMESTAMPTZ(6);

CREATE UNIQUE INDEX "signup_intents_app_begin_token_hash_key" ON "signup_intents"("app_begin_token_hash");
CREATE UNIQUE INDEX "signup_intents_app_code_hash_key" ON "signup_intents"("app_code_hash");
