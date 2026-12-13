-- Free answers: questions the assistant answers without a model call, counted so the saving can be seen.
-- Additive only: old code ignores the new table. No question or reply text is stored.

-- CreateTable
CREATE TABLE "ai_free_answer_logs" (
    "id" UUID NOT NULL,
    "company_id" UUID NOT NULL,
    "user_id" UUID NOT NULL,
    "channel" VARCHAR(16) NOT NULL,
    "tier" VARCHAR(16) NOT NULL,
    "key" VARCHAR(64) NOT NULL,
    "created_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "ai_free_answer_logs_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "ai_free_answer_logs_company_id_user_id_created_at_idx" ON "ai_free_answer_logs"("company_id", "user_id", "created_at");

-- CreateIndex
CREATE INDEX "ai_free_answer_logs_created_at_idx" ON "ai_free_answer_logs"("created_at");

-- AddForeignKey
ALTER TABLE "ai_free_answer_logs" ADD CONSTRAINT "ai_free_answer_logs_company_id_fkey" FOREIGN KEY ("company_id") REFERENCES "companies"("id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "ai_free_answer_logs" ADD CONSTRAINT "ai_free_answer_logs_user_id_fkey" FOREIGN KEY ("user_id") REFERENCES "users"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- Row-level security: each row is visible to its own company only (or to system access).
DO $$
DECLARE
  unscoped constant text := 'current_setting(''app.allow_unscoped_access'', true) = ''true''';
  company constant text := '(NULLIF(current_setting(''app.current_company_id'', true), ''''))::uuid';
  cond text := format('(%s OR company_id = %s)', unscoped, company);
BEGIN
  EXECUTE 'ALTER TABLE ai_free_answer_logs ENABLE ROW LEVEL SECURITY';
  EXECUTE 'DROP POLICY IF EXISTS rls_ai_free_answer_logs_company ON ai_free_answer_logs';
  EXECUTE format('CREATE POLICY rls_ai_free_answer_logs_company ON ai_free_answer_logs USING %s WITH CHECK %s', cond, cond);
  EXECUTE 'ALTER TABLE ai_free_answer_logs FORCE ROW LEVEL SECURITY';
END $$;
