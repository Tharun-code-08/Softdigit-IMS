-- CRM step 3 (#1093): AI scoring of leads.
-- Rollback: drop tables crm_lead_scores and crm_ai_runs, then the five new columns of crm_leads and both new types.
-- The value CRM of "AiUsagePurpose" can stay: nothing writes it without the code.

-- CreateEnum
CREATE TYPE "CrmTemperature" AS ENUM ('HOT', 'WARM', 'COLD');

-- CreateEnum
CREATE TYPE "CrmVerify" AS ENUM ('PENDING', 'INTERESTED', 'MISTAKE', 'NO_ANSWER', 'TRY_AGAIN');

-- AlterEnum
ALTER TYPE "AiUsagePurpose" ADD VALUE 'CRM';

-- AlterTable
ALTER TABLE "crm_leads" ADD COLUMN     "ai_due_at" TIMESTAMPTZ(6),
ADD COLUMN     "marks" TEXT[] DEFAULT ARRAY[]::TEXT[],
ADD COLUMN     "points" INTEGER,
ADD COLUMN     "temperature" "CrmTemperature",
ADD COLUMN     "verify" "CrmVerify";

-- CreateTable
CREATE TABLE "crm_lead_scores" (
    "id" UUID NOT NULL,
    "company_id" UUID NOT NULL,
    "lead_id" UUID NOT NULL,
    "temperature" "CrmTemperature" NOT NULL,
    "points" INTEGER NOT NULL,
    "reason" TEXT NOT NULL,
    "signals" JSONB NOT NULL,
    "facts" JSONB NOT NULL,
    "marks" TEXT[] DEFAULT ARRAY[]::TEXT[],
    "model" TEXT NOT NULL,
    "prompt_version" TEXT NOT NULL,
    "created_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "crm_lead_scores_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "crm_ai_runs" (
    "id" UUID NOT NULL,
    "company_id" UUID NOT NULL,
    "shop_id" UUID,
    "lead_id" UUID,
    "kind" TEXT NOT NULL,
    "model" TEXT NOT NULL,
    "input_tokens" INTEGER NOT NULL DEFAULT 0,
    "output_tokens" INTEGER NOT NULL DEFAULT 0,
    "cost_micros" BIGINT NOT NULL DEFAULT 0,
    "failed" BOOLEAN NOT NULL DEFAULT false,
    "created_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "crm_ai_runs_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "crm_lead_scores_lead_id_created_at_idx" ON "crm_lead_scores"("lead_id", "created_at");

-- CreateIndex
CREATE INDEX "crm_lead_scores_company_id_idx" ON "crm_lead_scores"("company_id");

-- CreateIndex
CREATE INDEX "crm_ai_runs_company_id_created_at_idx" ON "crm_ai_runs"("company_id", "created_at");

-- CreateIndex
CREATE INDEX "crm_ai_runs_lead_id_idx" ON "crm_ai_runs"("lead_id");

-- CreateIndex
CREATE INDEX "crm_leads_ai_due_at_idx" ON "crm_leads"("ai_due_at");

-- AddForeignKey
ALTER TABLE "crm_lead_scores" ADD CONSTRAINT "crm_lead_scores_company_id_fkey" FOREIGN KEY ("company_id") REFERENCES "companies"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "crm_lead_scores" ADD CONSTRAINT "crm_lead_scores_lead_id_fkey" FOREIGN KEY ("lead_id") REFERENCES "crm_leads"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "crm_ai_runs" ADD CONSTRAINT "crm_ai_runs_company_id_fkey" FOREIGN KEY ("company_id") REFERENCES "companies"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "crm_ai_runs" ADD CONSTRAINT "crm_ai_runs_lead_id_fkey" FOREIGN KEY ("lead_id") REFERENCES "crm_leads"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- Every row belongs to one company.
DO $$
DECLARE
  cond constant text := '(current_setting(''app.allow_unscoped_access'', true) = ''true'' OR company_id = (NULLIF(current_setting(''app.current_company_id'', true), ''''))::uuid)';
BEGIN
  ALTER TABLE crm_lead_scores ENABLE ROW LEVEL SECURITY;
  DROP POLICY IF EXISTS rls_crm_lead_scores_company ON crm_lead_scores;
  EXECUTE format('CREATE POLICY rls_crm_lead_scores_company ON crm_lead_scores USING %s WITH CHECK %s', cond, cond);
  ALTER TABLE crm_lead_scores FORCE ROW LEVEL SECURITY;
END $$;

-- Every row belongs to one company.
DO $$
DECLARE
  cond constant text := '(current_setting(''app.allow_unscoped_access'', true) = ''true'' OR company_id = (NULLIF(current_setting(''app.current_company_id'', true), ''''))::uuid)';
BEGIN
  ALTER TABLE crm_ai_runs ENABLE ROW LEVEL SECURITY;
  DROP POLICY IF EXISTS rls_crm_ai_runs_company ON crm_ai_runs;
  EXECUTE format('CREATE POLICY rls_crm_ai_runs_company ON crm_ai_runs USING %s WITH CHECK %s', cond, cond);
  ALTER TABLE crm_ai_runs FORCE ROW LEVEL SECURITY;
END $$;
