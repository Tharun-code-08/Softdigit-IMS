-- B2.1c: sales document lines record the rate the price lists and rules suggested, the list and
-- rules behind it, whether the rate was changed by hand, and free lines a rule gives.
-- Every column is nullable or has a constant default, so no table is rewritten; existing lines read
-- as "no suggestion, not manual, not free". Rollback: drop the five columns from the three tables
-- (and the constraints with them) and remove 'pricing:override' from roles.permissions.

ALTER TABLE "sales_quote_items" ADD COLUMN "is_free" BOOLEAN NOT NULL DEFAULT false,
ADD COLUMN "price_list_id" UUID,
ADD COLUMN "pricing_rule_ids" UUID[] DEFAULT ARRAY[]::UUID[],
ADD COLUMN "rate_manual" BOOLEAN NOT NULL DEFAULT false,
ADD COLUMN "suggested_rate" DECIMAL(12,2);

ALTER TABLE "sales_order_items" ADD COLUMN "is_free" BOOLEAN NOT NULL DEFAULT false,
ADD COLUMN "price_list_id" UUID,
ADD COLUMN "pricing_rule_ids" UUID[] DEFAULT ARRAY[]::UUID[],
ADD COLUMN "rate_manual" BOOLEAN NOT NULL DEFAULT false,
ADD COLUMN "suggested_rate" DECIMAL(12,2);

ALTER TABLE "invoice_items" ADD COLUMN "is_free" BOOLEAN NOT NULL DEFAULT false,
ADD COLUMN "price_list_id" UUID,
ADD COLUMN "pricing_rule_ids" UUID[] DEFAULT ARRAY[]::UUID[],
ADD COLUMN "rate_manual" BOOLEAN NOT NULL DEFAULT false,
ADD COLUMN "suggested_rate" DECIMAL(12,2);

-- Foreign keys added NOT VALID and validated separately, so the large line tables are not locked
-- against writes while existing rows (all null) are checked.
ALTER TABLE "sales_quote_items" ADD CONSTRAINT "sales_quote_items_price_list_id_fkey" FOREIGN KEY ("price_list_id") REFERENCES "price_lists"("id") ON DELETE SET NULL ON UPDATE CASCADE NOT VALID;
ALTER TABLE "sales_order_items" ADD CONSTRAINT "sales_order_items_price_list_id_fkey" FOREIGN KEY ("price_list_id") REFERENCES "price_lists"("id") ON DELETE SET NULL ON UPDATE CASCADE NOT VALID;
ALTER TABLE "invoice_items" ADD CONSTRAINT "invoice_items_price_list_id_fkey" FOREIGN KEY ("price_list_id") REFERENCES "price_lists"("id") ON DELETE SET NULL ON UPDATE CASCADE NOT VALID;
ALTER TABLE "sales_quote_items" VALIDATE CONSTRAINT "sales_quote_items_price_list_id_fkey";
ALTER TABLE "sales_order_items" VALIDATE CONSTRAINT "sales_order_items_price_list_id_fkey";
ALTER TABLE "invoice_items" VALIDATE CONSTRAINT "invoice_items_price_list_id_fkey";

-- A free line is free: its rate is zero.
ALTER TABLE "sales_quote_items" ADD CONSTRAINT "sales_quote_items_free_zero" CHECK (NOT "is_free" OR "unit_price" = 0);
ALTER TABLE "sales_order_items" ADD CONSTRAINT "sales_order_items_free_zero" CHECK (NOT "is_free" OR "unit_price" = 0);
ALTER TABLE "invoice_items" ADD CONSTRAINT "invoice_items_free_zero" CHECK (NOT "is_free" OR "unit_price" = 0);

-- pricing:override: change a rate the price lists and rules suggested (only checked while the
-- pricing module is on). Granted to every role that can write sales documents, mirroring
-- prisma/seed.ts, so nothing is blocked until an admin takes it away. Idempotent. A company that
-- edited a role keeps its edited list (role_permissions_v1 in system_settings) and ticks it there.
UPDATE roles r
SET permissions = r.permissions || '["pricing:override"]'::jsonb,
    updated_at = now()
WHERE r.name::text IN ('OWNER', 'ADMIN', 'INVENTORY_MANAGER', 'ACCOUNTANT')
  AND jsonb_typeof(r.permissions) = 'array'
  AND NOT r.permissions ? 'pricing:override';
