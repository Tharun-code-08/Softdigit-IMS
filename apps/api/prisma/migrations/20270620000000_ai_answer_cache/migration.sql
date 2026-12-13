-- Free answers, step 3: model answers to general questions, reused. Additive only: old code ignores the table.
-- A row with no company is shared with every workspace.

-- CreateTable
CREATE TABLE "ai_answer_cache" (
    "id" UUID NOT NULL,
    "company_id" UUID,
    "question" TEXT NOT NULL,
    "question_hash" VARCHAR(64) NOT NULL,
    "language" VARCHAR(8) NOT NULL,
    "prompt_version" VARCHAR(16) NOT NULL,
    "embedding" BYTEA,
    "answer" TEXT NOT NULL,
    "answer_embedding" BYTEA,
    "status" VARCHAR(16) NOT NULL DEFAULT 'CANDIDATE',
    "seen" INTEGER NOT NULL DEFAULT 1,
    "hits" INTEGER NOT NULL DEFAULT 0,
    "shadow_hits" INTEGER NOT NULL DEFAULT 0,
    "shadow_agreement" DOUBLE PRECISION NOT NULL DEFAULT 0,
    "created_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMPTZ(6) NOT NULL,
    "last_hit_at" TIMESTAMPTZ(6),

    CONSTRAINT "ai_answer_cache_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE UNIQUE INDEX "ai_answer_cache_company_id_question_hash_language_prompt_ve_key" ON "ai_answer_cache"("company_id", "question_hash", "language", "prompt_version");

-- CreateIndex
CREATE INDEX "ai_answer_cache_language_prompt_version_company_id_idx" ON "ai_answer_cache"("language", "prompt_version", "company_id");

-- AddForeignKey
ALTER TABLE "ai_answer_cache" ADD CONSTRAINT "ai_answer_cache_company_id_fkey" FOREIGN KEY ("company_id") REFERENCES "companies"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- Row-level security. A company reads its own rows and the shared ones; it writes only its own. Shared rows are
-- written with system access alone, so a tenant's update or delete of a shared row changes nothing.
DO $$
DECLARE
  unscoped constant text := 'current_setting(''app.allow_unscoped_access'', true) = ''true''';
  company constant text := '(NULLIF(current_setting(''app.current_company_id'', true), ''''))::uuid';
  own text := format('(%s OR company_id = %s)', unscoped, company);
BEGIN
  EXECUTE 'ALTER TABLE ai_answer_cache ENABLE ROW LEVEL SECURITY';
  EXECUTE 'DROP POLICY IF EXISTS rls_ai_answer_cache_company ON ai_answer_cache';
  EXECUTE 'DROP POLICY IF EXISTS rls_ai_answer_cache_shared_read ON ai_answer_cache';
  EXECUTE format('CREATE POLICY rls_ai_answer_cache_company ON ai_answer_cache USING %s WITH CHECK %s', own, own);
  EXECUTE 'CREATE POLICY rls_ai_answer_cache_shared_read ON ai_answer_cache FOR SELECT USING (company_id IS NULL)';
  EXECUTE 'ALTER TABLE ai_answer_cache FORCE ROW LEVEL SECURITY';
END $$;
