-- SaaS invoice numbers (SINV-YYYYMM-NNNNN) are unique across the platform, but they were picked as "highest + 1" by
-- reading subscription_invoices, which forced row-level security limits to the current tenant inside a tenant request.
-- A tenant could therefore be given a number another tenant already holds (unique violation). Numbers now come from
-- this counter: one row per month prefix, advanced with an atomic upsert. It holds no tenant data, so no RLS.

CREATE TABLE "subscription_invoice_counters" (
    "prefix" VARCHAR(20) NOT NULL,
    "last_seq" INTEGER NOT NULL,
    "updated_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    CONSTRAINT "subscription_invoice_counters_pkey" PRIMARY KEY ("prefix"),
    CONSTRAINT "subscription_invoice_counters_last_seq_check" CHECK ("last_seq" >= 0)
);

-- Start each month after the highest number already issued. subscription_invoices has forced RLS: read it unscoped
-- for this one statement (the setting lasts until the migration's session ends; nothing else runs in it).
SELECT set_config('app.allow_unscoped_access', 'true', false);
INSERT INTO "subscription_invoice_counters" ("prefix", "last_seq")
SELECT substring("invoice_number" FROM 1 FOR 12) AS prefix,
       MAX(CAST(substring("invoice_number" FROM 13) AS INTEGER)) AS last_seq
FROM "subscription_invoices"
WHERE "invoice_number" ~ '^SINV-[0-9]{6}-[0-9]{1,9}$'
GROUP BY 1;
SELECT set_config('app.allow_unscoped_access', 'false', false);

-- Rollback: DROP TABLE "subscription_invoice_counters"; and deploy the previous build (which reads invoices again).
