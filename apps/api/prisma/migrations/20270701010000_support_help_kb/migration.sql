-- Support knowledge base. Additive only: a new enum and two new tables.
--
-- support_help_articles: what the support bot searches and cites; admins edit it from the Control Center without a
-- deploy. The ten shipped articles are seeded published, so an upgraded database starts exactly where the code's
-- hard-coded list was; from then on the table is the only source.
-- support_help_article_revisions: the previous content of every save, for the article's history.

-- CreateEnum
CREATE TYPE "SupportHelpStatus" AS ENUM ('PUBLISHED', 'DRAFT', 'ARCHIVED');

-- The migration seeds a platform table whose policy is system-only: give this migration's own session the same
-- flag the runtime uses (the restore's own session stays scoped otherwise).
SELECT set_config('app.allow_unscoped_access', 'true', false);

-- CreateTable
CREATE TABLE "support_help_articles" (
    "id" UUID NOT NULL,
    "slug" VARCHAR(60) NOT NULL,
    "title" VARCHAR(120) NOT NULL,
    "category" VARCHAR(40),
    "keywords" TEXT[] NOT NULL DEFAULT ARRAY[]::TEXT[],
    "summary" VARCHAR(300),
    "steps" TEXT[] NOT NULL DEFAULT ARRAY[]::TEXT[],
    "status" "SupportHelpStatus" NOT NULL DEFAULT 'DRAFT',
    "revision" INTEGER NOT NULL DEFAULT 1,
    "sort_order" INTEGER NOT NULL DEFAULT 100,
    "updated_by_id" UUID,
    "created_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMPTZ(6) NOT NULL,

    CONSTRAINT "support_help_articles_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "support_help_article_revisions" (
    "id" UUID NOT NULL,
    "article_id" UUID NOT NULL,
    "revision" INTEGER NOT NULL,
    "title" VARCHAR(120) NOT NULL,
    "category" VARCHAR(40),
    "keywords" TEXT[] NOT NULL DEFAULT ARRAY[]::TEXT[],
    "summary" VARCHAR(300),
    "steps" TEXT[] NOT NULL DEFAULT ARRAY[]::TEXT[],
    "status" "SupportHelpStatus" NOT NULL,
    "updated_by_id" UUID,
    "created_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "support_help_article_revisions_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE UNIQUE INDEX "support_help_articles_slug_key" ON "support_help_articles"("slug");

-- CreateIndex
CREATE INDEX "support_help_articles_status_category_idx" ON "support_help_articles"("status", "category");

-- CreateIndex
CREATE INDEX "support_help_article_revisions_article_id_revision_idx" ON "support_help_article_revisions"("article_id", "revision");

-- The bot and the Control Center read the platform's own articles; tenants never see the table (fail closed).
ALTER TABLE "support_help_articles" ENABLE ROW LEVEL SECURITY;
CREATE POLICY rls_support_help_articles_system ON "support_help_articles"
  USING (current_setting('app.allow_unscoped_access', true) = 'true')
  WITH CHECK (current_setting('app.allow_unscoped_access', true) = 'true');
ALTER TABLE "support_help_articles" FORCE ROW LEVEL SECURITY;

ALTER TABLE "support_help_article_revisions" ENABLE ROW LEVEL SECURITY;
CREATE POLICY rls_support_help_article_revisions_system ON "support_help_article_revisions"
  USING (current_setting('app.allow_unscoped_access', true) = 'true')
  WITH CHECK (current_setting('app.allow_unscoped_access', true) = 'true');
ALTER TABLE "support_help_article_revisions" FORCE ROW LEVEL SECURITY;

-- AddForeignKey
ALTER TABLE "support_help_article_revisions" ADD CONSTRAINT "support_help_article_revisions_article_id_fkey" FOREIGN KEY ("article_id") REFERENCES "support_help_articles"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- The ten shipped help articles, idempotently (ON CONFLICT DO NOTHING: once an admin edits an article, a re-run never
-- overwrites their words). The slugs are the ids the code cited before the table existed, so old citations still read.
INSERT INTO "support_help_articles" ("id", "slug", "title", "category", "keywords", "summary", "steps", "status", "revision", "sort_order", "updated_at") VALUES
  ('1f2a2002-0000-4000-8000-000000000001', 'create-po', 'Creating a Purchase Order', 'procurement',
   ARRAY['PO','purchase order','supplier order','buy','procure'],
   'Raise an order for a supplier from Procurement, add what you need and submit it.',
   ARRAY['Go to Procurement → Purchase Orders.','Click "Create PO" and choose a supplier.','Add line items with quantities, UoM, and expected price.','Set delivery date, payment terms, and plant (shop).','Save as draft, then submit when ready for processing.','Track status from the list or open the PO detail view.'],
   'PUBLISHED', 1, 10, CURRENT_TIMESTAMP),
  ('1f2a2002-0000-4000-8000-000000000002', 'rfq-bids', 'Managing RFQs and Bids', 'procurement',
   ARRAY['RFQ','bid','quotation request','quote','tender','compare bids','award','vendor','vendors','supplier quotation'],
   'Invite suppliers to quote on what you need, compare their bids and award the best.',
   ARRAY['Go to Procurement → RFQ / Bids.','Click "Create RFQ", add items, and invite suppliers.','Send the RFQ — suppliers receive a portal link by email.','Collect responses via Supplier Portal or manual entry.','Open "Compare Bids" to score and shortlist responses.','Award the RFQ and convert to a purchase order when ready.'],
   'PUBLISHED', 1, 20, CURRENT_TIMESTAMP),
  ('1f2a2002-0000-4000-8000-000000000003', 'sales-quote', 'Creating a Sales Quotation', 'sales',
   ARRAY['quote','quotation','estimate','price list to customer','convert to SO'],
   'Send a customer a priced quote and turn it into a sales order when they accept.',
   ARRAY['Go to Sales → Sales Quotations.','Click "Create Quote" and select a customer.','Add line items with product, quantity, and unit price.','Send the quotation to the customer (mark as sent).','When accepted, use "Convert to SO" to create a sales order.','Fulfill the sales order and generate an invoice if needed.'],
   'PUBLISHED', 1, 30, CURRENT_TIMESTAMP),
  ('1f2a2002-0000-4000-8000-000000000004', 'goods-receipt', 'Receiving Goods', 'warehouse',
   ARRAY['GR','goods receipt','inward','delivery','receive stock','supplier delivery'],
   'Record what arrived from a supplier and post it so stock increases at once.',
   ARRAY['Go to Warehouse → Goods Receipts.','Click "Create GR" and link to a purchase order when applicable.','Confirm plant, storage location, and line quantities received.','Enter batch or reference numbers if your process requires them.','Post the receipt — on-hand stock updates immediately.','Review stock on Products or Warehouse after posting.'],
   'PUBLISHED', 1, 40, CURRENT_TIMESTAMP),
  ('1f2a2002-0000-4000-8000-000000000005', 'exports', 'Downloading PDFs & CSV Exports', 'reports',
   ARRAY['PDF','CSV','download','export','print','printable','excel'],
   'Printable PDFs for documents, CSV downloads for every list and report.',
   ARRAY['Open a Purchase Order or Sales Order detail page.','Click "Download PDF" for a printable document.','On Sales Orders, use "Generate Invoice" after fulfillment when billing.','On list pages (Products, Suppliers, Customers), use "Export CSV".','Reports tab exports use the export action on each report table.'],
   'PUBLISHED', 1, 50, CURRENT_TIMESTAMP),
  ('1f2a2002-0000-4000-8000-000000000006', 'master-data', 'Setting Up Companies, Plants & Locations', 'setup',
   ARRAY['companies','plants','shops','storage location','locations','master data','bin'],
   'Create your legal entities, their plants (shops) and bin-level storage locations.',
   ARRAY['Go to Master Data → Companies and create your legal entities.','Add Plants (shops) under each company with contact details.','Create Storage Locations per plant for bin-level tracking.','Assign products to plants when creating or editing SKUs.','Shop users only see data scoped to their assigned plant.'],
   'PUBLISHED', 1, 60, CURRENT_TIMESTAMP),
  ('1f2a2002-0000-4000-8000-000000000007', 'products-stock', 'Managing Products & Stock Levels', 'warehouse',
   ARRAY['SKU','products','stock levels','min/max','reorder','thresholds','inventory','low stock','out of stock','bulk upload'],
   'Create SKUs, assign them to plants and control stock thresholds and counts.',
   ARRAY['Go to Master Data → Products to create SKUs and categories.','Use plant assignments for min/max and reorder settings.','Bulk upload inventory thresholds via the Excel template.','Low-stock and out-of-stock KPIs appear on the Products page.','Goods receipts increase stock; goods issues decrease it.'],
   'PUBLISHED', 1, 70, CURRENT_TIMESTAMP),
  ('1f2a2002-0000-4000-8000-000000000008', 'goods-issue', 'Issuing Goods (Goods Issue)', 'warehouse',
   ARRAY['GI','goods issue','issue stock','outward','deduct stock','dispatch out'],
   'Issue stock out of a plant and post the document so the balance drops at once.',
   ARRAY['Go to Warehouse → Goods Issues.','Create a new issue and select the issuing plant.','Search products by code and add quantities to issue.','Post the document to deduct stock from the location.','Cancelled or draft issues do not affect on-hand balances.'],
   'PUBLISHED', 1, 80, CURRENT_TIMESTAMP),
  ('1f2a2002-0000-4000-8000-000000000009', 'reports', 'Running Reports', 'reports',
   ARRAY['reports','inventory report','sales report','procurement report','movements','analytics','KPI'],
   'Inventory, procurement, sales and movement reports, filterable and exportable.',
   ARRAY['Go to Reports from the sidebar (admin roles).','Choose a tab: inventory, procurement, sales, or movements.','Apply date range and plant filters where available.','Use export actions to download CSV for offline analysis.','Refresh the page header control to reload live metrics.'],
   'PUBLISHED', 1, 90, CURRENT_TIMESTAMP),
  ('1f2a2002-0000-4000-8000-00000000000a', 'jump-menu', 'Jump Menu & Keyboard Shortcuts', 'app',
   ARRAY['jump','ctrl+k','cmd+k','command palette','quick find','keyboard shortcuts','shortcuts','compass'],
   'Find any page, SKU or supplier from the keyboard with Ctrl+K.',
   ARRAY['Press Ctrl+K (⌘K on Mac) or tap the compass icon to open Jump.','Type a page name, SKU, supplier, or workflow keyword.','Use arrow keys to move, Enter to navigate, Esc to close.','Fullscreen toggle lives in the top header bar.'],
   'PUBLISHED', 1, 100, CURRENT_TIMESTAMP),
  ('1f2a2002-0000-4000-8000-00000000000b', 'supplier-portal', 'Supplier Portal Invitations', 'procurement',
   ARRAY['supplier portal','invite supplier','supplier link','portal sign-in','supplier login','secure link'],
   'Suppliers quote on your RFQs through a secure portal link, without an account in your workspace.',
   ARRAY['Ensure suppliers have a valid email in Master Data → Suppliers.','Create an RFQ and add suppliers to the invite list.','Send the RFQ — each supplier gets a secure portal link.','They submit pricing without logging into your main tenant.','Review submissions on RFQ detail and Compare Bids pages.'],
   'PUBLISHED', 1, 110, CURRENT_TIMESTAMP)
ON CONFLICT ("slug") DO NOTHING;

-- Rollback: DELETE FROM support_help_article_revisions; DROP TABLE support_help_article_revisions,
-- support_help_articles; DROP TYPE "SupportHelpStatus". The bot falls back to the compile-time article list, so it
-- keeps working before and after the rollback.

-- The seed's unscoped flag is revoked: the deploy session ends scoped as it began.
SELECT set_config('app.allow_unscoped_access', 'false', false);
