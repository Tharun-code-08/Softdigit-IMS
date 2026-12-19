-- Versioned, provenance-aware agent memory and conservative execution recovery.
ALTER TABLE "conversations"
  ADD COLUMN "summary_version" INTEGER NOT NULL DEFAULT 0,
  ADD COLUMN "summary_provenance" JSONB;

ALTER TABLE "ai_answer_cache"
  ADD COLUMN "answer_hash" VARCHAR(64),
  ADD COLUMN "source_conversation_id" UUID,
  ADD COLUMN "provenance" JSONB,
  ADD COLUMN "context_hash" VARCHAR(64);

-- Context-bound cache keys never match pre-context rows. The marker is not a computed context hash.
UPDATE "ai_answer_cache"
SET "context_hash" = '0000000000000000000000000000000000000000000000000000000000000000'
WHERE "context_hash" IS NULL;

ALTER TABLE "ai_answer_cache"
  ALTER COLUMN "context_hash" SET NOT NULL;

DROP INDEX "ai_answer_cache_company_id_question_hash_language_prompt_ve_key";

-- The old company NULL key allowed duplicate shared rows. Collapse those legacy duplicates before
-- enforcing the context key; preserve a retirement signal and otherwise keep the newest answer.
WITH "ranked_shared" AS (
  SELECT
    "id",
    ROW_NUMBER() OVER (
      PARTITION BY "question_hash", "language", "prompt_version", "context_hash"
      ORDER BY "updated_at" DESC, "created_at" DESC, "id"
    ) AS "position",
    BOOL_OR("status" = 'RETIRED') OVER (
      PARTITION BY "question_hash", "language", "prompt_version", "context_hash"
    ) AS "any_retired"
  FROM "ai_answer_cache"
  WHERE "company_id" IS NULL
),
"preserve_retirement" AS (
  UPDATE "ai_answer_cache" AS "cache"
  SET "status" = 'RETIRED'
  FROM "ranked_shared" AS "ranked"
  WHERE "cache"."id" = "ranked"."id"
    AND "ranked"."position" = 1
    AND "ranked"."any_retired"
)
DELETE FROM "ai_answer_cache" AS "cache"
USING "ranked_shared" AS "ranked"
WHERE "cache"."id" = "ranked"."id"
  AND "ranked"."position" > 1;

CREATE UNIQUE INDEX "ai_answer_cache_company_question_prompt_context_key"
  ON "ai_answer_cache"("company_id", "question_hash", "language", "prompt_version", "context_hash");
CREATE UNIQUE INDEX "ai_answer_cache_shared_question_prompt_context_key"
  ON "ai_answer_cache"("question_hash", "language", "prompt_version", "context_hash")
  WHERE "company_id" IS NULL;

ALTER TABLE "document_readings"
  ADD COLUMN "derivation" VARCHAR(24) NOT NULL DEFAULT 'VISION_MODEL',
  ADD COLUMN "source_message_ids" UUID[] NOT NULL DEFAULT ARRAY[]::UUID[],
  ADD COLUMN "source_intake_document_id" UUID,
  ADD COLUMN "input_sha256" TEXT[] NOT NULL DEFAULT ARRAY[]::TEXT[];

ALTER TABLE "agent_tasks"
  ADD COLUMN "outcome_unknown" BOOLEAN NOT NULL DEFAULT false,
  ADD COLUMN "origin_turn_id" UUID,
  ADD COLUMN "origin_reading_id" UUID;

-- Existing failures predate explicit outcome classification; do not silently treat them as safely retryable.
UPDATE "agent_tasks" SET "outcome_unknown" = true WHERE "status" = 'FAILED';

ALTER TABLE "agent_task_steps"
  ADD COLUMN "failure_kind" VARCHAR(32);

ALTER TABLE "agent_tasks"
  ADD CONSTRAINT "agent_tasks_origin_reading_id_fkey"
  FOREIGN KEY ("origin_reading_id") REFERENCES "document_readings"("id") ON DELETE SET NULL ON UPDATE CASCADE;

CREATE INDEX "agent_tasks_origin_turn_id_idx" ON "agent_tasks"("origin_turn_id");
CREATE INDEX "agent_tasks_origin_reading_id_idx" ON "agent_tasks"("origin_reading_id");
