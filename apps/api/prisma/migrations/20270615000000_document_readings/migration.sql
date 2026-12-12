-- AI photo reading: what the assistant read off a photo of a note, bill or list (web and WhatsApp chat).

ALTER TABLE "ai_usage_logs" ADD COLUMN "document_count" SMALLINT NOT NULL DEFAULT 0;

CREATE TABLE "document_readings" (
    "id" UUID NOT NULL,
    "number" SERIAL NOT NULL,
    "company_id" UUID NOT NULL,
    "user_id" UUID NOT NULL,
    "conversation_id" UUID,
    "turn_id" UUID,
    "source" VARCHAR(12) NOT NULL,
    "kind" VARCHAR(24) NOT NULL,
    "image_count" SMALLINT NOT NULL DEFAULT 1,
    "image_keys" TEXT[],
    "images_deleted_at" TIMESTAMPTZ(6),
    "reading" JSONB NOT NULL,
    "matched" JSONB NOT NULL,
    "model" TEXT NOT NULL,
    "prompt_version" VARCHAR(16) NOT NULL,
    "cost_micros" BIGINT NOT NULL DEFAULT 0,
    "expires_at" TIMESTAMPTZ(6) NOT NULL,
    "created_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "document_readings_pkey" PRIMARY KEY ("id")
);

CREATE UNIQUE INDEX "document_readings_number_key" ON "document_readings"("number");
CREATE INDEX "document_readings_company_id_created_at_idx" ON "document_readings"("company_id", "created_at");
CREATE INDEX "document_readings_conversation_id_idx" ON "document_readings"("conversation_id");
CREATE INDEX "document_readings_expires_at_idx" ON "document_readings"("expires_at");

ALTER TABLE "document_readings" ADD CONSTRAINT "document_readings_company_id_fkey" FOREIGN KEY ("company_id") REFERENCES "companies"("id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "document_readings" ADD CONSTRAINT "document_readings_user_id_fkey" FOREIGN KEY ("user_id") REFERENCES "users"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- Row-level security: each row is visible to its own company only (or to system access).
DO $$
DECLARE
  unscoped constant text := 'current_setting(''app.allow_unscoped_access'', true) = ''true''';
  company constant text := '(NULLIF(current_setting(''app.current_company_id'', true), ''''))::uuid';
  cond text := format('(%s OR company_id = %s)', unscoped, company);
BEGIN
  EXECUTE 'ALTER TABLE document_readings ENABLE ROW LEVEL SECURITY';
  EXECUTE 'DROP POLICY IF EXISTS rls_document_readings_company ON document_readings';
  EXECUTE format('CREATE POLICY rls_document_readings_company ON document_readings USING %s WITH CHECK %s', cond, cond);
  EXECUTE 'ALTER TABLE document_readings FORCE ROW LEVEL SECURITY';
END $$;
