-- Shopify products and stock levels out (#195).

-- What a sync needs beyond its connection: for a stock sync, the shop whose
-- stock it sends and the Shopify location it sets.
ALTER TABLE "integration_syncs" ADD COLUMN "options" JSONB;

-- Which record of an external system a record of ours is: for a product, the
-- Shopify variant it is (external_id), with its product and inventory item.
CREATE TABLE "integration_links" (
    "id" UUID NOT NULL DEFAULT gen_random_uuid(),
    "company_id" UUID NOT NULL,
    "connection_id" UUID NOT NULL,
    "entity" TEXT NOT NULL,
    "local_id" UUID NOT NULL,
    "external_id" TEXT NOT NULL,
    "detail" JSONB NOT NULL DEFAULT '{}',
    "created_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "integration_links_pkey" PRIMARY KEY ("id")
);

CREATE UNIQUE INDEX "integration_links_connection_id_entity_local_id_key" ON "integration_links"("connection_id", "entity", "local_id");
CREATE UNIQUE INDEX "integration_links_connection_id_entity_external_id_key" ON "integration_links"("connection_id", "entity", "external_id");
CREATE INDEX "integration_links_company_id_idx" ON "integration_links"("company_id");

ALTER TABLE "integration_links" ADD CONSTRAINT "integration_links_company_id_fkey" FOREIGN KEY ("company_id") REFERENCES "companies"("id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "integration_links" ADD CONSTRAINT "integration_links_connection_id_fkey" FOREIGN KEY ("connection_id") REFERENCES "integration_connections"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- Fail-closed tenant isolation, like the other company tables.
ALTER TABLE "integration_links" ENABLE ROW LEVEL SECURITY;
CREATE POLICY rls_integration_links_company ON "integration_links"
  USING (current_setting('app.allow_unscoped_access', true) = 'true'
         OR company_id = (NULLIF(current_setting('app.current_company_id', true), ''))::uuid)
  WITH CHECK (current_setting('app.allow_unscoped_access', true) = 'true'
              OR company_id = (NULLIF(current_setting('app.current_company_id', true), ''))::uuid);
ALTER TABLE "integration_links" FORCE ROW LEVEL SECURITY;
