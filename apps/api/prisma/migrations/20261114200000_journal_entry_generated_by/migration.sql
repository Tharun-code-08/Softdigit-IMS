-- Accounting roadmap slice 1.5b: mark journal entries a tool made (the
-- opening-balance tool writes OPENING:<SECTION>:<n>), so it can find and
-- replace its own drafts. Additive, nullable, guarded.
ALTER TABLE "journal_entry_header" ADD COLUMN IF NOT EXISTS "generated_by" TEXT;
CREATE INDEX IF NOT EXISTS "journal_entry_header_company_id_generated_by_idx" ON "journal_entry_header" ("company_id", "generated_by");
