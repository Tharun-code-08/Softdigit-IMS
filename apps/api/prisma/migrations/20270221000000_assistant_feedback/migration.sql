-- Assistant v2, phase 4: thumbs up or down on assistant replies.
-- One row per reply (it goes with the reply, and so with a deleted chat). The reason is a fixed list: nothing the
-- person types is stored. Rows are company data under forced RLS; the platform summary reads totals with system access.
-- ai_usage_logs.prompt_version records which built-in prompt a call ran with, so feedback can be totalled by prompt.

-- CreateEnum
CREATE TYPE "AssistantFeedbackValue" AS ENUM ('UP', 'DOWN');

-- CreateEnum
CREATE TYPE "AssistantFeedbackReason" AS ENUM ('WRONG_NUMBERS', 'DIDNT_ANSWER', 'TOO_LONG', 'OTHER');

-- AlterTable
ALTER TABLE "ai_usage_logs" ADD COLUMN     "prompt_version" VARCHAR(16);

-- CreateTable
CREATE TABLE "assistant_feedback" (
    "id" UUID NOT NULL,
    "company_id" UUID NOT NULL,
    "message_id" UUID NOT NULL,
    "user_id" UUID NOT NULL,
    "value" "AssistantFeedbackValue" NOT NULL,
    "reason" "AssistantFeedbackReason",
    "model" VARCHAR(64),
    "prompt_version" VARCHAR(16),
    "created_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMPTZ(6) NOT NULL,

    CONSTRAINT "assistant_feedback_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE UNIQUE INDEX "assistant_feedback_message_id_key" ON "assistant_feedback"("message_id");

-- CreateIndex
CREATE INDEX "assistant_feedback_company_id_created_at_idx" ON "assistant_feedback"("company_id", "created_at");

-- CreateIndex
CREATE INDEX "assistant_feedback_created_at_idx" ON "assistant_feedback"("created_at");

-- AddForeignKey
ALTER TABLE "assistant_feedback" ADD CONSTRAINT "assistant_feedback_company_id_fkey" FOREIGN KEY ("company_id") REFERENCES "companies"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "assistant_feedback" ADD CONSTRAINT "assistant_feedback_message_id_fkey" FOREIGN KEY ("message_id") REFERENCES "messages"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "assistant_feedback" ADD CONSTRAINT "assistant_feedback_user_id_fkey" FOREIGN KEY ("user_id") REFERENCES "users"("id") ON DELETE CASCADE ON UPDATE CASCADE;


ALTER TABLE "assistant_feedback" ENABLE ROW LEVEL SECURITY;
CREATE POLICY rls_assistant_feedback_company ON "assistant_feedback"
  USING (current_setting('app.allow_unscoped_access', true) = 'true' OR company_id = NULLIF(current_setting('app.current_company_id', true), '')::uuid)
  WITH CHECK (current_setting('app.allow_unscoped_access', true) = 'true' OR company_id = NULLIF(current_setting('app.current_company_id', true), '')::uuid);
ALTER TABLE "assistant_feedback" FORCE ROW LEVEL SECURITY;
