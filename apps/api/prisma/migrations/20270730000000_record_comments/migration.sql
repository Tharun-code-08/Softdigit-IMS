-- CreateEnum
CREATE TYPE "CommentedRecordType" AS ENUM ('MATERIAL_REQUEST', 'PURCHASE_ORDER', 'GOODS_RECEIPT', 'PRODUCT');

-- CreateEnum
CREATE TYPE "RecordAttachmentState" AS ENUM ('PENDING', 'READY');

-- CreateTable
CREATE TABLE "record_comments" (
    "id" UUID NOT NULL,
    "company_id" UUID NOT NULL,
    "record_type" "CommentedRecordType" NOT NULL,
    "record_id" UUID NOT NULL,
    "author_id" UUID NOT NULL,
    "body" VARCHAR(2000),
    "key" UUID NOT NULL,
    "created_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "deleted_at" TIMESTAMPTZ(6),
    "deleted_by_id" UUID,
    "orphaned_at" TIMESTAMPTZ(6),

    CONSTRAINT "record_comments_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "record_attachments" (
    "id" UUID NOT NULL,
    "company_id" UUID NOT NULL,
    "comment_id" UUID NOT NULL,
    "key" UUID NOT NULL,
    "file_name" VARCHAR(200) NOT NULL,
    "content_type" VARCHAR(100),
    "size_bytes" INTEGER,
    "storage_key" TEXT,
    "state" "RecordAttachmentState" NOT NULL DEFAULT 'PENDING',
    "created_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "deleted_at" TIMESTAMPTZ(6),
    "deleted_by_id" UUID,
    "file_removed_at" TIMESTAMPTZ(6),

    CONSTRAINT "record_attachments_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "record_comments_company_id_record_type_record_id_created_at_idx" ON "record_comments"("company_id", "record_type", "record_id", "created_at");

-- CreateIndex
CREATE UNIQUE INDEX "record_comments_company_id_key_key" ON "record_comments"("company_id", "key");

-- CreateIndex
CREATE INDEX "record_attachments_company_id_deleted_at_idx" ON "record_attachments"("company_id", "deleted_at");

-- CreateIndex
CREATE UNIQUE INDEX "record_attachments_comment_id_key_key" ON "record_attachments"("comment_id", "key");

-- AddForeignKey
ALTER TABLE "record_comments" ADD CONSTRAINT "record_comments_company_id_fkey" FOREIGN KEY ("company_id") REFERENCES "companies"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "record_attachments" ADD CONSTRAINT "record_attachments_comment_id_fkey" FOREIGN KEY ("comment_id") REFERENCES "record_comments"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "record_attachments" ADD CONSTRAINT "record_attachments_company_id_fkey" FOREIGN KEY ("company_id") REFERENCES "companies"("id") ON DELETE CASCADE ON UPDATE CASCADE;


-- A comment and its files belong to one company.
DO $$
DECLARE
  cond constant text := '(current_setting(''app.allow_unscoped_access'', true) = ''true'' OR company_id = (NULLIF(current_setting(''app.current_company_id'', true), ''''))::uuid)';
  t text;
BEGIN
  FOREACH t IN ARRAY ARRAY['record_comments', 'record_attachments'] LOOP
    EXECUTE format('ALTER TABLE %I ENABLE ROW LEVEL SECURITY', t);
    EXECUTE format('DROP POLICY IF EXISTS %I ON %I', 'rls_' || t || '_company', t);
    EXECUTE format('CREATE POLICY %I ON %I USING %s WITH CHECK %s', 'rls_' || t || '_company', t, cond, cond);
    EXECUTE format('ALTER TABLE %I FORCE ROW LEVEL SECURITY', t);
  END LOOP;
END $$;
