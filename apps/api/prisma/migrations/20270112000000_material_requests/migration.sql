-- B3.3a: material requests (a shop asking for goods, approved through the approvals inbox).
-- Two new tables with forced row-level security, three enums, and a new ApprovalType value. No change to
-- existing rows. Rollback: drop material_request_items, material_requests and the three enums; the
-- ApprovalType value can stay (Postgres cannot drop an enum value; nothing uses it once the tables are gone).

-- CreateEnum
CREATE TYPE "MaterialRequestStatus" AS ENUM ('DRAFT', 'PENDING_APPROVAL', 'APPROVED', 'REJECTED', 'ORDERED', 'CANCELLED');

-- CreateEnum
CREATE TYPE "MaterialRequestPurpose" AS ENUM ('PURCHASE', 'TRANSFER');

-- CreateEnum
CREATE TYPE "MaterialRequestSource" AS ENUM ('MANUAL', 'REORDER');

-- AlterEnum
ALTER TYPE "ApprovalType" ADD VALUE 'MATERIAL_REQUEST';

-- CreateTable
CREATE TABLE "material_requests" (
    "id" UUID NOT NULL,
    "company_id" UUID NOT NULL,
    "shop_id" UUID NOT NULL,
    "request_number" TEXT NOT NULL,
    "request_date" DATE NOT NULL,
    "required_by" DATE,
    "purpose" "MaterialRequestPurpose" NOT NULL DEFAULT 'PURCHASE',
    "status" "MaterialRequestStatus" NOT NULL DEFAULT 'DRAFT',
    "source" "MaterialRequestSource" NOT NULL DEFAULT 'MANUAL',
    "notes" TEXT,
    "requested_by" UUID,
    "approval_assignee_id" UUID,
    "approval_id" UUID,
    "submitted_at" TIMESTAMPTZ(6),
    "decided_by" UUID,
    "decided_at" TIMESTAMPTZ(6),
    "rejection_reason" TEXT,
    "created_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMPTZ(6) NOT NULL,

    CONSTRAINT "material_requests_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "material_request_items" (
    "id" UUID NOT NULL,
    "company_id" UUID NOT NULL,
    "request_id" UUID NOT NULL,
    "product_id" UUID NOT NULL,
    "quantity" DECIMAL(15,3) NOT NULL,
    "ordered_quantity" DECIMAL(15,3) NOT NULL DEFAULT 0,
    "notes" TEXT,

    CONSTRAINT "material_request_items_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE UNIQUE INDEX "material_requests_approval_id_key" ON "material_requests"("approval_id");

-- CreateIndex
CREATE INDEX "material_requests_company_id_status_idx" ON "material_requests"("company_id", "status");

-- CreateIndex
CREATE INDEX "material_requests_shop_id_status_idx" ON "material_requests"("shop_id", "status");

-- CreateIndex
CREATE UNIQUE INDEX "material_requests_shop_id_request_number_key" ON "material_requests"("shop_id", "request_number");

-- CreateIndex
CREATE INDEX "material_request_items_company_id_idx" ON "material_request_items"("company_id");

-- CreateIndex
CREATE INDEX "material_request_items_product_id_idx" ON "material_request_items"("product_id");

-- CreateIndex
CREATE UNIQUE INDEX "material_request_items_request_id_product_id_key" ON "material_request_items"("request_id", "product_id");

-- AddForeignKey
ALTER TABLE "material_requests" ADD CONSTRAINT "material_requests_company_id_fkey" FOREIGN KEY ("company_id") REFERENCES "companies"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "material_requests" ADD CONSTRAINT "material_requests_shop_id_fkey" FOREIGN KEY ("shop_id") REFERENCES "shops"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "material_request_items" ADD CONSTRAINT "material_request_items_company_id_fkey" FOREIGN KEY ("company_id") REFERENCES "companies"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "material_request_items" ADD CONSTRAINT "material_request_items_request_id_fkey" FOREIGN KEY ("request_id") REFERENCES "material_requests"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "material_request_items" ADD CONSTRAINT "material_request_items_product_id_fkey" FOREIGN KEY ("product_id") REFERENCES "products"("id") ON DELETE RESTRICT ON UPDATE CASCADE;


ALTER TABLE "material_requests" ENABLE ROW LEVEL SECURITY;
CREATE POLICY rls_material_requests_company ON "material_requests"
  USING (current_setting('app.allow_unscoped_access', true) = 'true'
         OR "company_id" = NULLIF(current_setting('app.current_company_id', true), '')::uuid)
  WITH CHECK (current_setting('app.allow_unscoped_access', true) = 'true'
              OR "company_id" = NULLIF(current_setting('app.current_company_id', true), '')::uuid);
ALTER TABLE "material_requests" FORCE ROW LEVEL SECURITY;

ALTER TABLE "material_request_items" ENABLE ROW LEVEL SECURITY;
CREATE POLICY rls_material_request_items_company ON "material_request_items"
  USING (current_setting('app.allow_unscoped_access', true) = 'true'
         OR "company_id" = NULLIF(current_setting('app.current_company_id', true), '')::uuid)
  WITH CHECK (current_setting('app.allow_unscoped_access', true) = 'true'
              OR "company_id" = NULLIF(current_setting('app.current_company_id', true), '')::uuid);
ALTER TABLE "material_request_items" FORCE ROW LEVEL SECURITY;
