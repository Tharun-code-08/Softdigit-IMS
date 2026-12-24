-- HR: the privacy notice of a company in versions, and what each person answered. Idempotent.
--
-- Rollback: DROP TABLE hr_notice_answers, hr_notices;
--   DROP TYPE "HrNoticeReply", "HrNoticeWay", "HrNoticeLanguage";

DO $$ BEGIN CREATE TYPE "HrNoticeReply" AS ENUM ('READ', 'NOT_AGREED', 'BANK_YES', 'BANK_NO'); EXCEPTION WHEN duplicate_object THEN NULL; END $$;
DO $$ BEGIN CREATE TYPE "HrNoticeWay" AS ENUM ('APP', 'PAPER'); EXCEPTION WHEN duplicate_object THEN NULL; END $$;
DO $$ BEGIN CREATE TYPE "HrNoticeLanguage" AS ENUM ('EN', 'TA'); EXCEPTION WHEN duplicate_object THEN NULL; END $$;

-- Without a version it is the draft.
CREATE TABLE IF NOT EXISTS "hr_notices" (
    "id" UUID NOT NULL,
    "company_id" UUID NOT NULL,
    "version" INTEGER,
    "text" TEXT NOT NULL,
    "text_tamil" TEXT,
    "bank_text" TEXT NOT NULL,
    "bank_text_tamil" TEXT,
    "bank_version" INTEGER,
    "contact_name" VARCHAR(150) NOT NULL,
    "contact_reach" VARCHAR(150) NOT NULL,
    "valid_from" DATE,
    "published_at" TIMESTAMPTZ(6),
    "published_by_id" UUID,
    "edit" INTEGER NOT NULL,
    "edited_at" TIMESTAMPTZ(6) NOT NULL,
    "edited_by_id" UUID,
    CONSTRAINT "hr_notices_pkey" PRIMARY KEY ("id"),
    CONSTRAINT "hr_notices_company_id_fkey" FOREIGN KEY ("company_id") REFERENCES "companies"("id") ON DELETE CASCADE ON UPDATE CASCADE,
    CONSTRAINT "hr_notices_published_by_id_fkey" FOREIGN KEY ("published_by_id") REFERENCES "users"("id") ON DELETE SET NULL ON UPDATE CASCADE,
    CONSTRAINT "hr_notices_edited_by_id_fkey" FOREIGN KEY ("edited_by_id") REFERENCES "users"("id") ON DELETE SET NULL ON UPDATE CASCADE,
    CONSTRAINT "hr_notices_published_check" CHECK (num_nonnulls("version", "bank_version", "valid_from", "published_at") IN (0, 4))
);

-- Rows are only added.
CREATE TABLE IF NOT EXISTS "hr_notice_answers" (
    "id" UUID NOT NULL,
    "company_id" UUID NOT NULL,
    "employee_id" UUID NOT NULL,
    "notice_id" UUID NOT NULL,
    "reply" "HrNoticeReply" NOT NULL,
    "way" "HrNoticeWay" NOT NULL,
    "language" "HrNoticeLanguage",
    "day" DATE NOT NULL,
    "key" UUID,
    "answered_at" TIMESTAMPTZ(6) NOT NULL,
    "user_id" UUID,
    CONSTRAINT "hr_notice_answers_pkey" PRIMARY KEY ("id"),
    CONSTRAINT "hr_notice_answers_company_id_fkey" FOREIGN KEY ("company_id") REFERENCES "companies"("id") ON DELETE CASCADE ON UPDATE CASCADE,
    CONSTRAINT "hr_notice_answers_employee_id_fkey" FOREIGN KEY ("employee_id") REFERENCES "employees"("id") ON DELETE CASCADE ON UPDATE CASCADE,
    -- Checked at the end of the statement: deleting a company takes both, and nothing else deletes an answered notice.
    CONSTRAINT "hr_notice_answers_notice_id_fkey" FOREIGN KEY ("notice_id") REFERENCES "hr_notices"("id") ON DELETE NO ACTION ON UPDATE CASCADE,
    CONSTRAINT "hr_notice_answers_user_id_fkey" FOREIGN KEY ("user_id") REFERENCES "users"("id") ON DELETE SET NULL ON UPDATE CASCADE,
    CONSTRAINT "hr_notice_answers_app_check" CHECK ("way" = 'PAPER' OR ("key" IS NOT NULL AND "language" IS NOT NULL))
);

CREATE UNIQUE INDEX IF NOT EXISTS "hr_notices_company_id_version_key" ON "hr_notices"("company_id", "version");
-- NULLs are all different for the index above.
CREATE UNIQUE INDEX IF NOT EXISTS "hr_notices_one_draft_key" ON "hr_notices"("company_id") WHERE "version" IS NULL;
CREATE INDEX IF NOT EXISTS "hr_notices_published_by_id_idx" ON "hr_notices"("published_by_id");
CREATE INDEX IF NOT EXISTS "hr_notices_edited_by_id_idx" ON "hr_notices"("edited_by_id");
CREATE UNIQUE INDEX IF NOT EXISTS "hr_notice_answers_employee_id_key_reply_key" ON "hr_notice_answers"("employee_id", "key", "reply");
CREATE INDEX IF NOT EXISTS "hr_notice_answers_employee_id_day_answered_at_idx" ON "hr_notice_answers"("employee_id", "day", "answered_at");
CREATE INDEX IF NOT EXISTS "hr_notice_answers_company_id_idx" ON "hr_notice_answers"("company_id");
CREATE INDEX IF NOT EXISTS "hr_notice_answers_notice_id_idx" ON "hr_notice_answers"("notice_id");
CREATE INDEX IF NOT EXISTS "hr_notice_answers_user_id_idx" ON "hr_notice_answers"("user_id");

-- Tenant isolation (fail closed, company scoped), as for hr_holidays.
DO $$
DECLARE
  cond constant text := '(current_setting(''app.allow_unscoped_access'', true) = ''true'' OR company_id = (NULLIF(current_setting(''app.current_company_id'', true), ''''))::uuid)';
  tbl text;
BEGIN
  FOREACH tbl IN ARRAY ARRAY['hr_notices', 'hr_notice_answers'] LOOP
    EXECUTE format('ALTER TABLE %I ENABLE ROW LEVEL SECURITY', tbl);
    EXECUTE format('DROP POLICY IF EXISTS %I ON %I', 'rls_' || tbl || '_company', tbl);
    EXECUTE format('CREATE POLICY %I ON %I USING %s WITH CHECK %s', 'rls_' || tbl || '_company', tbl, cond, cond);
    EXECUTE format('ALTER TABLE %I FORCE ROW LEVEL SECURITY', tbl);
  END LOOP;
END $$;
