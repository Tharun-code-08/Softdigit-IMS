-- Support thread memory. Additive only: one new table.
--
-- support_thread_memory: what the bot remembers between a customer's turns — the facts the chat established (an order
-- number, a SKU, a shop), harvested from its diagnostic lookups, and the brief of the transcript that no longer fits
-- the context window. One row per conversation (the primary key).

-- CreateTable
CREATE TABLE "support_thread_memory" (
    "conversation_id" UUID NOT NULL,
    "company_id" UUID NOT NULL,
    "facts" JSONB NOT NULL DEFAULT '[]',
    "brief" VARCHAR(2000),
    "brief_at_count" INTEGER NOT NULL DEFAULT 0,
    "created_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMPTZ(6) NOT NULL,

    CONSTRAINT "support_thread_memory_pkey" PRIMARY KEY ("conversation_id")
);

-- CreateIndex
CREATE INDEX "support_thread_memory_company_id_idx" ON "support_thread_memory"("company_id");

-- The facts hold the customer's own identifiers; the same visibility as the conversation itself. The bot writes with
-- system access (its turns run there), and reads land under the same policy.
ALTER TABLE "support_thread_memory" ENABLE ROW LEVEL SECURITY;
CREATE POLICY rls_support_thread_memory_company ON "support_thread_memory"
  USING (current_setting('app.allow_unscoped_access', true) = 'true' OR company_id = NULLIF(current_setting('app.current_company_id', true), '')::uuid)
  WITH CHECK (current_setting('app.allow_unscoped_access', true) = 'true' OR company_id = NULLIF(current_setting('app.current_company_id', true), '')::uuid);
ALTER TABLE "support_thread_memory" FORCE ROW LEVEL SECURITY;

-- AddForeignKey
ALTER TABLE "support_thread_memory" ADD CONSTRAINT "support_thread_memory_conversation_id_fkey" FOREIGN KEY ("conversation_id") REFERENCES "support_conversations"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "support_thread_memory" ADD CONSTRAINT "support_thread_memory_company_id_fkey" FOREIGN KEY ("company_id") REFERENCES "companies"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- Rollback: DROP TABLE support_thread_memory. The bot answers with the transcript alone, as before the table existed.
