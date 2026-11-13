-- Restore supplier_contacts and supplier_bank_accounts where they are missing.
--
-- 20260523160000_supplier_vendor_profile creates both tables only when
-- `suppliers` exists at that moment. Production recorded that migration as
-- applied without creating them, so 20261108150000_rls_child_tables (which
-- enables row-level security on both) failed there with "relation
-- supplier_bank_accounts does not exist" (2026-11-12). schema.prisma declares
-- both tables, so the Prisma client expects them on every database.
--
-- Same DDL as 20260523160000_supplier_vendor_profile. Every statement is
-- idempotent: on a database that already has the tables (any fresh migrate
-- deploy) this does nothing.

CREATE TABLE IF NOT EXISTS "supplier_contacts" (
  "id" UUID NOT NULL,
  "supplier_id" UUID NOT NULL,
  "salutation" TEXT,
  "first_name" TEXT,
  "last_name" TEXT,
  "email" TEXT,
  "phone" TEXT,
  "mobile" TEXT,
  "is_primary" BOOLEAN NOT NULL DEFAULT false,
  "created_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "updated_at" TIMESTAMPTZ(6) NOT NULL,
  CONSTRAINT "supplier_contacts_pkey" PRIMARY KEY ("id")
);

CREATE INDEX IF NOT EXISTS "supplier_contacts_supplier_id_idx"
  ON "supplier_contacts"("supplier_id");

CREATE TABLE IF NOT EXISTS "supplier_bank_accounts" (
  "id" UUID NOT NULL,
  "supplier_id" UUID NOT NULL,
  "account_name" TEXT,
  "bank_name" TEXT,
  "account_number" TEXT,
  "ifsc" TEXT,
  "is_primary" BOOLEAN NOT NULL DEFAULT false,
  "created_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "updated_at" TIMESTAMPTZ(6) NOT NULL,
  CONSTRAINT "supplier_bank_accounts_pkey" PRIMARY KEY ("id")
);

CREATE INDEX IF NOT EXISTS "supplier_bank_accounts_supplier_id_idx"
  ON "supplier_bank_accounts"("supplier_id");

DO $$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'supplier_contacts_supplier_id_fkey') THEN
    ALTER TABLE "supplier_contacts"
      ADD CONSTRAINT "supplier_contacts_supplier_id_fkey"
      FOREIGN KEY ("supplier_id") REFERENCES "suppliers"("id")
      ON DELETE CASCADE ON UPDATE CASCADE;
  END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'supplier_bank_accounts_supplier_id_fkey') THEN
    ALTER TABLE "supplier_bank_accounts"
      ADD CONSTRAINT "supplier_bank_accounts_supplier_id_fkey"
      FOREIGN KEY ("supplier_id") REFERENCES "suppliers"("id")
      ON DELETE CASCADE ON UPDATE CASCADE;
  END IF;
END $$;
