-- Customer payments (receipts) get their own read permission (ASVS V8.2.1), as supplier payments did in
-- 20270215000000_supplier_bill_payment_read.
--
-- Until now any role holding shop:read could list and open customer payments, their PDFs and email history, the
-- payments on an invoice's page, customer statements and the money received this month on the finance overview.
-- That included EMPLOYEE, SALES, VIEWER and WAREHOUSE_STAFF. Reading them now needs customer_payment:read. Invoices themselves stay
-- on shop:read (a product decision: sales staff need them).
--
-- Mirrors prisma/seed.ts: every role that holds shop:read today keeps access, except EMPLOYEE, SALES, VIEWER and
-- WAREHOUSE_STAFF (and SHOP_USER, its legacy name). Warehouse staff keep supplier bills and payments for receiving.
-- Writes are unchanged.
--
-- Idempotent: each step only appends the permission where it is missing.
-- Rollback: remove customer_payment:read from roles, role overrides and api_keys, together with the code.

-- 1. The shared role rows.
UPDATE roles r
SET permissions = r.permissions || '["customer_payment:read"]'::jsonb,
    updated_at = now()
WHERE r.name::text IN ('OWNER', 'ADMIN', 'INVENTORY_MANAGER', 'PURCHASE_MANAGER', 'ACCOUNTANT')
  AND jsonb_typeof(r.permissions) = 'array'
  AND (r.permissions ? 'shop:read' OR r.name::text IN ('OWNER', 'ADMIN'))
  AND NOT r.permissions ? 'customer_payment:read';

-- 2. Companies' edited roles (role_permissions_v1 in system_settings): the same kept roles, when they hold shop:read.
UPDATE system_settings s
SET value = rebuilt.value,
    updated_at = now()
FROM (
  SELECT st.id,
         jsonb_object_agg(
           e.role_name,
           CASE
             WHEN e.role_name IN ('INVENTORY_MANAGER', 'PURCHASE_MANAGER', 'ACCOUNTANT')
               AND jsonb_typeof(e.perms) = 'array'
               AND e.perms ? 'shop:read'
               AND NOT e.perms ? 'customer_payment:read'
             THEN e.perms || '["customer_payment:read"]'::jsonb
             ELSE e.perms
           END
         ) AS value
  FROM system_settings st
  CROSS JOIN LATERAL jsonb_each(st.value) AS e(role_name, perms)
  WHERE st.key LIKE 'role\_permissions\_v1:company:%'
    AND jsonb_typeof(st.value) = 'object'
  GROUP BY st.id
) AS rebuilt
WHERE s.id = rebuilt.id
  AND s.value IS DISTINCT FROM rebuilt.value;

-- 3. Existing API keys that hold shop:read, so integrations keep working. A key never does more than its creator's
-- role allows on each request, so a key made by a SALES or warehouse user still cannot read customer payments.
SELECT set_config('app.allow_unscoped_access', 'true', false);

UPDATE api_keys k
SET permissions = k.permissions || ARRAY['customer_payment:read']
WHERE 'shop:read' = ANY (k.permissions)
  AND k.revoked_at IS NULL
  AND NOT ('customer_payment:read' = ANY (k.permissions));

SELECT set_config('app.allow_unscoped_access', '', false);
