-- Accounting permissions and the ACCOUNTANT role (accounting roadmap slice 0.7).
-- Production gets role permissions from migrations, not the seed, so this
-- mirrors prisma/seed.ts. Every statement is idempotent.

-- OWNER and ADMIN get every accounting permission they do not have yet.
UPDATE roles r
SET permissions = r.permissions || missing.perms,
    updated_at = now()
FROM (
  SELECT ro.id, jsonb_agg(p) AS perms
  FROM roles ro
  CROSS JOIN unnest(ARRAY[
    'accounting:read', 'accounting:post', 'accounting:approve', 'accounting:close',
    'accounting:bank', 'accounting:tax', 'accounting:report'
  ]) AS p
  WHERE ro.name IN ('OWNER', 'ADMIN')
    AND jsonb_typeof(ro.permissions) = 'array'
    AND NOT ro.permissions ? p
  GROUP BY ro.id
) AS missing
WHERE r.id = missing.id;

-- The ACCOUNTANT role: the books plus read access to the documents they come from.
INSERT INTO roles (id, name, permissions, created_at, updated_at)
VALUES (
  gen_random_uuid(),
  'ACCOUNTANT',
  '["accounting:read", "accounting:post", "accounting:approve", "accounting:close",
    "accounting:bank", "accounting:tax", "accounting:report",
    "shop:read", "company:read", "contract:read", "product:read", "storage_location:read",
    "supplier:read", "purchase_order:read", "goods_receipt:read", "goods_issue:read",
    "stock_transfer:read", "damage:read", "report:view", "report:export", "audit_log:read"]'::jsonb,
  now(),
  now()
)
ON CONFLICT (name) DO NOTHING;
