-- CRM step 5: automations.
ALTER TYPE "ApprovalType" ADD VALUE IF NOT EXISTS 'CRM_AUTOMATION';
ALTER TYPE "AlertType" ADD VALUE IF NOT EXISTS 'LEAD_AUTOMATION';

ALTER TABLE "crm_leads" ADD COLUMN "labels" TEXT[] DEFAULT ARRAY[]::TEXT[];
ALTER TABLE "crm_lead_events" ADD COLUMN "run_id" UUID, ADD COLUMN "auto_seen_at" TIMESTAMPTZ(6);
ALTER TABLE "crm_deal_events" ADD COLUMN "run_id" UUID, ADD COLUMN "auto_seen_at" TIMESTAMPTZ(6);
ALTER TABLE "crm_activities" ADD COLUMN "run_id" UUID, ADD COLUMN "auto_seen_at" TIMESTAMPTZ(6);
ALTER TABLE "crm_messages" ADD COLUMN "auto_seen_at" TIMESTAMPTZ(6);
ALTER TABLE "crm_submissions" ADD COLUMN "auto_seen_at" TIMESTAMPTZ(6);

-- What happened before automations starts none.
UPDATE "crm_lead_events" SET "auto_seen_at" = now();
UPDATE "crm_deal_events" SET "auto_seen_at" = now();
UPDATE "crm_activities" SET "auto_seen_at" = now();
UPDATE "crm_messages" SET "auto_seen_at" = now();
UPDATE "crm_submissions" SET "auto_seen_at" = now();

CREATE INDEX "crm_lead_events_unseen_idx" ON "crm_lead_events"("company_id", "created_at") WHERE "auto_seen_at" IS NULL;
CREATE INDEX "crm_deal_events_unseen_idx" ON "crm_deal_events"("company_id", "created_at") WHERE "auto_seen_at" IS NULL;
CREATE INDEX "crm_activities_unseen_idx" ON "crm_activities"("company_id", "created_at") WHERE "auto_seen_at" IS NULL;
CREATE INDEX "crm_messages_unseen_idx" ON "crm_messages"("company_id", "created_at") WHERE "auto_seen_at" IS NULL;
CREATE INDEX "crm_submissions_unseen_idx" ON "crm_submissions"("company_id", "created_at") WHERE "auto_seen_at" IS NULL;

CREATE TABLE "crm_automation_runs" (
    "id" UUID NOT NULL,
    "company_id" UUID NOT NULL,
    "automation_key" TEXT NOT NULL,
    "setup_version" INTEGER NOT NULL,
    "record_type" TEXT NOT NULL,
    "record_id" UUID NOT NULL,
    "lead_id" UUID NOT NULL,
    "deal_id" UUID,
    "source_key" TEXT NOT NULL,
    "chain" TEXT[] DEFAULT ARRAY[]::TEXT[],
    "at" TEXT NOT NULL DEFAULT '0',
    "state" TEXT NOT NULL DEFAULT 'RUNNING',
    "resume_at" TIMESTAMPTZ(6),
    "waiting_for" TEXT,
    "waiting_since" TIMESTAMPTZ(6),
    "approval_id" UUID,
    "reason" TEXT,
    "seq" INTEGER NOT NULL DEFAULT 0,
    "attempts" INTEGER NOT NULL DEFAULT 0,
    "created_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMPTZ(6) NOT NULL,
    CONSTRAINT "crm_automation_runs_pkey" PRIMARY KEY ("id")
);

CREATE TABLE "crm_automation_steps" (
    "id" UUID NOT NULL,
    "company_id" UUID NOT NULL,
    "run_id" UUID NOT NULL,
    "seq" INTEGER NOT NULL,
    "at" TEXT NOT NULL,
    "what" TEXT NOT NULL,
    "state" TEXT NOT NULL,
    "note" TEXT,
    "error" TEXT,
    "created_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "finished_at" TIMESTAMPTZ(6),
    CONSTRAINT "crm_automation_steps_pkey" PRIMARY KEY ("id")
);

CREATE UNIQUE INDEX "crm_automation_runs_approval_id_key" ON "crm_automation_runs"("approval_id");
CREATE UNIQUE INDEX "crm_automation_runs_company_id_automation_key_source_key_key" ON "crm_automation_runs"("company_id", "automation_key", "source_key");
CREATE INDEX "crm_automation_runs_state_resume_at_idx" ON "crm_automation_runs"("state", "resume_at");
CREATE INDEX "crm_automation_runs_lead_id_created_at_idx" ON "crm_automation_runs"("lead_id", "created_at");
CREATE INDEX "crm_automation_runs_deal_id_idx" ON "crm_automation_runs"("deal_id");
CREATE INDEX "crm_automation_runs_company_id_created_at_idx" ON "crm_automation_runs"("company_id", "created_at");
CREATE UNIQUE INDEX "crm_automation_steps_run_id_seq_key" ON "crm_automation_steps"("run_id", "seq");
CREATE INDEX "crm_automation_steps_company_id_state_idx" ON "crm_automation_steps"("company_id", "state");

ALTER TABLE "crm_automation_runs" ADD CONSTRAINT "crm_automation_runs_company_id_fkey" FOREIGN KEY ("company_id") REFERENCES "companies"("id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "crm_automation_runs" ADD CONSTRAINT "crm_automation_runs_lead_id_fkey" FOREIGN KEY ("lead_id") REFERENCES "crm_leads"("id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "crm_automation_runs" ADD CONSTRAINT "crm_automation_runs_deal_id_fkey" FOREIGN KEY ("deal_id") REFERENCES "crm_deals"("id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "crm_automation_steps" ADD CONSTRAINT "crm_automation_steps_company_id_fkey" FOREIGN KEY ("company_id") REFERENCES "companies"("id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "crm_automation_steps" ADD CONSTRAINT "crm_automation_steps_run_id_fkey" FOREIGN KEY ("run_id") REFERENCES "crm_automation_runs"("id") ON DELETE CASCADE ON UPDATE CASCADE;

DO $$
DECLARE
  cond constant text := '(current_setting(''app.allow_unscoped_access'', true) = ''true'' OR company_id = (NULLIF(current_setting(''app.current_company_id'', true), ''''))::uuid)';
BEGIN
  ALTER TABLE crm_automation_runs ENABLE ROW LEVEL SECURITY;
  DROP POLICY IF EXISTS rls_crm_automation_runs_company ON crm_automation_runs;
  EXECUTE format('CREATE POLICY rls_crm_automation_runs_company ON crm_automation_runs USING %s WITH CHECK %s', cond, cond);
  ALTER TABLE crm_automation_runs FORCE ROW LEVEL SECURITY;
END $$;
DO $$
DECLARE
  cond constant text := '(current_setting(''app.allow_unscoped_access'', true) = ''true'' OR company_id = (NULLIF(current_setting(''app.current_company_id'', true), ''''))::uuid)';
BEGIN
  ALTER TABLE crm_automation_steps ENABLE ROW LEVEL SECURITY;
  DROP POLICY IF EXISTS rls_crm_automation_steps_company ON crm_automation_steps;
  EXECUTE format('CREATE POLICY rls_crm_automation_steps_company ON crm_automation_steps USING %s WITH CHECK %s', cond, cond);
  ALTER TABLE crm_automation_steps FORCE ROW LEVEL SECURITY;
END $$;
