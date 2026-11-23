-- B2.3a: more addresses and contacts for customers and suppliers. Two new tables only; the parties'
-- own address fields stay their main billing address, so nothing is copied or rewritten.
-- Rollback: drop party_addresses and party_contacts.

-- CreateTable
CREATE TABLE "party_addresses" (
    "id" UUID NOT NULL,
    "company_id" UUID NOT NULL,
    "customer_id" UUID,
    "supplier_id" UUID,
    "label" TEXT NOT NULL,
    "is_billing" BOOLEAN NOT NULL DEFAULT false,
    "is_shipping" BOOLEAN NOT NULL DEFAULT true,
    "is_default_shipping" BOOLEAN NOT NULL DEFAULT false,
    "line1" TEXT NOT NULL,
    "line2" TEXT,
    "city" TEXT,
    "state" TEXT,
    "postal_code" TEXT,
    "country" TEXT,
    "gstin" TEXT,
    "phone" TEXT,
    "is_active" BOOLEAN NOT NULL DEFAULT true,
    "created_by_id" UUID,
    "created_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMPTZ(6) NOT NULL,

    CONSTRAINT "party_addresses_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "party_contacts" (
    "id" UUID NOT NULL,
    "company_id" UUID NOT NULL,
    "customer_id" UUID,
    "supplier_id" UUID,
    "name" TEXT NOT NULL,
    "designation" TEXT,
    "email" TEXT,
    "phone" TEXT,
    "is_primary" BOOLEAN NOT NULL DEFAULT false,
    "is_active" BOOLEAN NOT NULL DEFAULT true,
    "created_by_id" UUID,
    "created_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMPTZ(6) NOT NULL,

    CONSTRAINT "party_contacts_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "party_addresses_company_id_idx" ON "party_addresses"("company_id");

-- CreateIndex
CREATE INDEX "party_addresses_customer_id_idx" ON "party_addresses"("customer_id");

-- CreateIndex
CREATE INDEX "party_addresses_supplier_id_idx" ON "party_addresses"("supplier_id");

-- CreateIndex
CREATE INDEX "party_contacts_company_id_idx" ON "party_contacts"("company_id");

-- CreateIndex
CREATE INDEX "party_contacts_customer_id_idx" ON "party_contacts"("customer_id");

-- CreateIndex
CREATE INDEX "party_contacts_supplier_id_idx" ON "party_contacts"("supplier_id");

-- AddForeignKey
ALTER TABLE "party_addresses" ADD CONSTRAINT "party_addresses_company_id_fkey" FOREIGN KEY ("company_id") REFERENCES "companies"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "party_addresses" ADD CONSTRAINT "party_addresses_customer_id_fkey" FOREIGN KEY ("customer_id") REFERENCES "customers"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "party_addresses" ADD CONSTRAINT "party_addresses_supplier_id_fkey" FOREIGN KEY ("supplier_id") REFERENCES "suppliers"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "party_contacts" ADD CONSTRAINT "party_contacts_company_id_fkey" FOREIGN KEY ("company_id") REFERENCES "companies"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "party_contacts" ADD CONSTRAINT "party_contacts_customer_id_fkey" FOREIGN KEY ("customer_id") REFERENCES "customers"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "party_contacts" ADD CONSTRAINT "party_contacts_supplier_id_fkey" FOREIGN KEY ("supplier_id") REFERENCES "suppliers"("id") ON DELETE CASCADE ON UPDATE CASCADE;


-- Each row belongs to exactly one customer or one supplier; an address is for billing, shipping or both.
ALTER TABLE "party_addresses" ADD CONSTRAINT "party_addresses_one_party" CHECK ((("customer_id" IS NOT NULL)::int + ("supplier_id" IS NOT NULL)::int) = 1);
ALTER TABLE "party_addresses" ADD CONSTRAINT "party_addresses_some_use" CHECK ("is_billing" OR "is_shipping");
ALTER TABLE "party_addresses" ADD CONSTRAINT "party_addresses_default_ships" CHECK (NOT "is_default_shipping" OR "is_shipping");
ALTER TABLE "party_contacts" ADD CONSTRAINT "party_contacts_one_party" CHECK ((("customer_id" IS NOT NULL)::int + ("supplier_id" IS NOT NULL)::int) = 1);

ALTER TABLE "party_addresses" ENABLE ROW LEVEL SECURITY;
CREATE POLICY rls_party_addresses_company ON "party_addresses"
  USING (current_setting('app.allow_unscoped_access', true) = 'true'
         OR "company_id" = NULLIF(current_setting('app.current_company_id', true), '')::uuid)
  WITH CHECK (current_setting('app.allow_unscoped_access', true) = 'true'
              OR "company_id" = NULLIF(current_setting('app.current_company_id', true), '')::uuid);
ALTER TABLE "party_addresses" FORCE ROW LEVEL SECURITY;

ALTER TABLE "party_contacts" ENABLE ROW LEVEL SECURITY;
CREATE POLICY rls_party_contacts_company ON "party_contacts"
  USING (current_setting('app.allow_unscoped_access', true) = 'true'
         OR "company_id" = NULLIF(current_setting('app.current_company_id', true), '')::uuid)
  WITH CHECK (current_setting('app.allow_unscoped_access', true) = 'true'
              OR "company_id" = NULLIF(current_setting('app.current_company_id', true), '')::uuid);
ALTER TABLE "party_contacts" FORCE ROW LEVEL SECURITY;
