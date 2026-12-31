-- The canteen menu a branch sells at its till (Guest house template), shared by the branch's computers.
-- A new table only. Rollback: drop pos_menus.

-- CreateTable
CREATE TABLE "pos_menus" (
    "id" UUID NOT NULL,
    "company_id" UUID NOT NULL,
    "shop_id" UUID NOT NULL,
    "items" JSONB NOT NULL,
    "version" INTEGER NOT NULL DEFAULT 1,
    "updated_by_id" UUID,
    "created_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMPTZ(6) NOT NULL,

    CONSTRAINT "pos_menus_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE UNIQUE INDEX "pos_menus_shop_id_key" ON "pos_menus"("shop_id");

-- CreateIndex
CREATE INDEX "pos_menus_company_id_idx" ON "pos_menus"("company_id");

-- AddForeignKey
ALTER TABLE "pos_menus" ADD CONSTRAINT "pos_menus_company_id_fkey" FOREIGN KEY ("company_id") REFERENCES "companies"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "pos_menus" ADD CONSTRAINT "pos_menus_shop_id_fkey" FOREIGN KEY ("shop_id") REFERENCES "shops"("id") ON DELETE CASCADE ON UPDATE CASCADE;


ALTER TABLE "pos_menus" ENABLE ROW LEVEL SECURITY;
CREATE POLICY rls_pos_menus_company ON "pos_menus"
  USING (current_setting('app.allow_unscoped_access', true) = 'true'
         OR "company_id" = NULLIF(current_setting('app.current_company_id', true), '')::uuid)
  WITH CHECK (current_setting('app.allow_unscoped_access', true) = 'true'
              OR "company_id" = NULLIF(current_setting('app.current_company_id', true), '')::uuid);
ALTER TABLE "pos_menus" FORCE ROW LEVEL SECURITY;
