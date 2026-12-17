-- Stock count engine: a checkpoint per counted line, one count at a time per product, and the history of
-- lines sent back to be counted again. No new enum values ("Recount required" is stored as REJECTED), so the
-- previous release can still read every row if this one is rolled back.

ALTER TABLE "stock_count_sessions"
  ADD COLUMN "name" TEXT,
  ADD COLUMN "scheduled_date" DATE,
  ADD COLUMN "cancelled_by" UUID,
  ADD COLUMN "cancelled_at" TIMESTAMPTZ(6),
  ADD COLUMN "cancel_reason" TEXT;

ALTER TABLE "stock_count_items"
  ADD COLUMN "counted_at" TIMESTAMPTZ(6),
  ADD COLUMN "unit_cost" DECIMAL(14,4),
  ADD COLUMN "flag" TEXT,
  ADD COLUMN "recount_required" BOOLEAN NOT NULL DEFAULT false,
  ADD COLUMN "approval_reason" TEXT,
  ADD COLUMN "approval_note" TEXT;

CREATE TABLE "stock_count_holds" (
  "company_id" UUID NOT NULL,
  "shop_id" UUID NOT NULL,
  "product_id" UUID NOT NULL,
  "session_id" UUID NOT NULL,
  "created_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  CONSTRAINT "stock_count_holds_pkey" PRIMARY KEY ("company_id", "shop_id", "product_id"),
  CONSTRAINT "stock_count_holds_session_id_fkey" FOREIGN KEY ("session_id")
    REFERENCES "stock_count_sessions"("id") ON DELETE CASCADE ON UPDATE CASCADE
);
CREATE INDEX "stock_count_holds_session_id_idx" ON "stock_count_holds" ("session_id");

CREATE TABLE "stock_count_recounts" (
  "id" UUID NOT NULL,
  "session_id" UUID NOT NULL,
  "product_id" UUID NOT NULL,
  "counted_qty" DECIMAL(12,3) NOT NULL,
  "expected_qty" DECIMAL(12,3),
  "serial_numbers" TEXT[] DEFAULT ARRAY[]::TEXT[],
  "counted_by" UUID,
  "counted_at" TIMESTAMPTZ(6),
  "sent_back_by" UUID NOT NULL,
  "sent_back_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "reason" TEXT NOT NULL,
  CONSTRAINT "stock_count_recounts_pkey" PRIMARY KEY ("id"),
  CONSTRAINT "stock_count_recounts_session_id_fkey" FOREIGN KEY ("session_id")
    REFERENCES "stock_count_sessions"("id") ON DELETE CASCADE ON UPDATE CASCADE
);
CREATE INDEX "stock_count_recounts_session_id_idx" ON "stock_count_recounts" ("session_id");

-- The tables below are forced row-security tables; the backfill runs across every company.
SELECT set_config('app.allow_unscoped_access', 'true', true);

-- Counts already sent or approved: the lines someone saved are counted. A line nobody saved stays uncounted,
-- so it can no longer be posted as zero.
UPDATE "stock_count_items" i SET "counted_at" = i."updated_at"
FROM "stock_count_sessions" s
WHERE s."id" = i."session_id" AND i."counted_by" IS NOT NULL
  AND s."status" IN ('PENDING_APPROVAL', 'APPROVED', 'POSTED', 'SUBMITTED', 'REVIEW');

-- Counts still open hold the figure from when they were created, not from when each line was counted, so
-- posting them would take later sales off twice. Their lines are to be saved again (the number stays shown).
UPDATE "stock_count_items" i SET "counted_by" = NULL
FROM "stock_count_sessions" s
WHERE s."id" = i."session_id" AND s."status" IN ('DRAFT', 'COUNTING', 'REJECTED', 'OPEN');

-- Counts under way hold their products. Where two already overlap, the older one keeps the product.
INSERT INTO "stock_count_holds" ("company_id", "shop_id", "product_id", "session_id")
SELECT s."company_id", s."shop_id", i."product_id", s."id"
FROM "stock_count_sessions" s
JOIN "stock_count_items" i ON i."session_id" = s."id"
WHERE s."status" IN ('COUNTING', 'REJECTED', 'PENDING_APPROVAL', 'APPROVED', 'SUBMITTED', 'REVIEW')
ORDER BY s."created_at"
ON CONFLICT DO NOTHING;

-- A newer count that overlapped an older one carries its own system figure for the same stock: posting both would
-- take the difference off twice. Its overlapping lines are to be counted again.
UPDATE "stock_count_items" i SET "counted_at" = NULL, "counted_by" = NULL
FROM "stock_count_sessions" s
WHERE s."id" = i."session_id" AND s."status" IN ('PENDING_APPROVAL', 'APPROVED', 'SUBMITTED', 'REVIEW')
  AND EXISTS (SELECT 1 FROM "stock_count_holds" h
              WHERE h."company_id" = s."company_id" AND h."shop_id" = s."shop_id"
                AND h."product_id" = i."product_id" AND h."session_id" <> s."id");

DO $$
DECLARE
  unscoped constant text := 'current_setting(''app.allow_unscoped_access'', true) = ''true''';
  company constant text := '(NULLIF(current_setting(''app.current_company_id'', true), ''''))::uuid';
  cond text;
BEGIN
  cond := format('(%s OR company_id = %s)', unscoped, company);
  EXECUTE 'ALTER TABLE stock_count_holds ENABLE ROW LEVEL SECURITY';
  EXECUTE format('CREATE POLICY rls_stock_count_holds_company ON stock_count_holds USING %1$s WITH CHECK %1$s', cond);
  EXECUTE 'ALTER TABLE stock_count_holds FORCE ROW LEVEL SECURITY';

  cond := format('(%s OR EXISTS (SELECT 1 FROM stock_count_sessions p WHERE p.id = stock_count_recounts.session_id))', unscoped);
  EXECUTE 'ALTER TABLE stock_count_recounts ENABLE ROW LEVEL SECURITY';
  EXECUTE format('CREATE POLICY rls_stock_count_recounts_company ON stock_count_recounts USING %1$s WITH CHECK %1$s', cond);
  EXECUTE 'ALTER TABLE stock_count_recounts FORCE ROW LEVEL SECURITY';
END $$;
