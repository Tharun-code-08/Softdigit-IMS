-- B6.1a (several shops per user), authorization foundation: the shops a person may act in
-- within a company, besides the home shop on their membership. Backfilled with each
-- membership's home shop, so every person's accessible shops are exactly what they are today
-- (company-wide roles still act in every shop of the company).

-- users, shops and company_memberships have forced row-level security: without this, a
-- migration run as the app role sees no rows and the backfill below would silently do nothing.
SELECT set_config('app.allow_unscoped_access', 'true', false);

-- CreateTable
CREATE TABLE "user_shop_access" (
    "id" UUID NOT NULL,
    "user_id" UUID NOT NULL,
    "company_id" UUID NOT NULL,
    "shop_id" UUID NOT NULL,
    "role_id" UUID,
    "created_by_id" UUID,
    "created_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "user_shop_access_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "user_shop_access_company_id_user_id_idx" ON "user_shop_access"("company_id", "user_id");

-- CreateIndex
CREATE UNIQUE INDEX "user_shop_access_user_id_shop_id_key" ON "user_shop_access"("user_id", "shop_id");

-- AddForeignKey
ALTER TABLE "user_shop_access" ADD CONSTRAINT "user_shop_access_user_id_fkey" FOREIGN KEY ("user_id") REFERENCES "users"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "user_shop_access" ADD CONSTRAINT "user_shop_access_company_id_fkey" FOREIGN KEY ("company_id") REFERENCES "companies"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "user_shop_access" ADD CONSTRAINT "user_shop_access_shop_id_fkey" FOREIGN KEY ("shop_id") REFERENCES "shops"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "user_shop_access" ADD CONSTRAINT "user_shop_access_role_id_fkey" FOREIGN KEY ("role_id") REFERENCES "roles"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- A row's company is its shop's company, whatever the writer passed: set from the shop on every
-- insert or shop change. The shop is read under the writer's own row-level security, so a shop
-- of another company is not found and the write is refused.
CREATE OR REPLACE FUNCTION user_shop_access_company() RETURNS trigger AS $$
DECLARE
  shop_company uuid;
BEGIN
  SELECT "company_id" INTO shop_company FROM "shops" WHERE "id" = NEW."shop_id";
  IF shop_company IS NULL THEN
    RAISE EXCEPTION 'user_shop_access: shop % has no company the writer may see', NEW."shop_id";
  END IF;
  NEW."company_id" := shop_company;
  RETURN NEW;
END;
$$ LANGUAGE plpgsql;

CREATE TRIGGER user_shop_access_set_company
  BEFORE INSERT OR UPDATE OF "shop_id", "company_id" ON "user_shop_access"
  FOR EACH ROW EXECUTE FUNCTION user_shop_access_company();

-- Backfill: each membership's home shop (active or suspended; a removed person keeps no access).
INSERT INTO "user_shop_access" ("id", "user_id", "company_id", "shop_id", "created_at")
SELECT gen_random_uuid(), m."user_id", s."company_id", m."default_shop_id", now()
FROM "company_memberships" m
JOIN "shops" s ON s."id" = m."default_shop_id" AND s."company_id" = m."company_id"
WHERE m."status" <> 'REMOVED'
ON CONFLICT ("user_id", "shop_id") DO NOTHING;

-- Tenant data: a company sees only its own rows; sign-in reads them with system access.
ALTER TABLE "user_shop_access" ENABLE ROW LEVEL SECURITY;
CREATE POLICY rls_user_shop_access_company ON "user_shop_access"
  USING (current_setting('app.allow_unscoped_access', true) = 'true'
         OR "company_id" = NULLIF(current_setting('app.current_company_id', true), '')::uuid)
  WITH CHECK (current_setting('app.allow_unscoped_access', true) = 'true'
              OR "company_id" = NULLIF(current_setting('app.current_company_id', true), '')::uuid);
ALTER TABLE "user_shop_access" FORCE ROW LEVEL SECURITY;
