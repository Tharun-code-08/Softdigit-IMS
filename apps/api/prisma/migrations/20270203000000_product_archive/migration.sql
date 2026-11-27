-- Archived products: deleting a product that has stock or history archives it instead of removing it.
ALTER TABLE "products" ADD COLUMN "archived_at" TIMESTAMPTZ(6);
ALTER TABLE "products" ADD COLUMN "archived_by" UUID;
