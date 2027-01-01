-- The Supervisor role (guest houses only; the API refuses it elsewhere) and the narrow stock permissions it is made of.
-- shop:read, shop:write and report:view also open bills and sales totals, so it gets none of them.
-- Whoever already holds the wider permissions gets the narrow one too, in the shared role lists (roles) and in each
-- company's own lists (system_settings, key role_permissions_v1:company:<id>), so the role editor shows it as on.
-- Every route still accepts the wider permission, so nobody gains or loses a page and API keys need no change.
-- Production gets role permissions from migrations, not the seed, so this mirrors prisma/seed.ts. Data only, idempotent.
-- Rollback: older code cannot read a roles row with this name, so its list of roles fails for every company while the row
-- is there. Before going back, give the people with this role another one (users, company_memberships, user_shop_access),
-- delete the open invitations to it (user_invitations), then: DELETE FROM roles WHERE name = 'SUPERVISOR';
-- The same holds between this migration and the start of the new code, so keep the two close together.

-- system_settings has row-level security: reach every company's rows for this change only.
SELECT set_config('app.allow_unscoped_access', 'true', false);

INSERT INTO roles (id, name, permissions, created_at, updated_at)
VALUES (gen_random_uuid(), 'SUPERVISOR', '["company:read", "store:read", "stock:read", "stock_count:write", "material_request:read", "material_request:write", "product:read", "storage_location:read", "supplier:read", "purchase_order:read", "purchase_order:create", "goods_receipt:read", "goods_receipt:create", "goods_issue:read", "goods_issue:create", "stock_transfer:read", "stock_transfer:create", "damage:read", "damage:create"]'::jsonb, now(), now())
ON CONFLICT (name) DO NOTHING;

UPDATE roles r
SET permissions = r.permissions || missing.perms,
    updated_at = now()
FROM (
  SELECT ro.id, jsonb_agg(t.narrow ORDER BY t.narrow) AS perms
  FROM roles ro
  JOIN (VALUES
    ('store:read', ARRAY['shop:read']),
    ('stock:read', ARRAY['shop:read', 'report:view']),
    ('stock_count:write', ARRAY['shop:write']),
    ('material_request:read', ARRAY['shop:read']),
    ('material_request:write', ARRAY['shop:write'])
  ) AS t(narrow, wider)
    ON ro.permissions ?& t.wider AND NOT ro.permissions ? t.narrow
  WHERE jsonb_typeof(ro.permissions) = 'array'
  GROUP BY ro.id
) AS missing
WHERE r.id = missing.id;

UPDATE system_settings s
SET value = patched.value,
    updated_at = now()
FROM (
  SELECT ss.id,
         jsonb_object_agg(
           e.role_name,
           CASE
             WHEN jsonb_typeof(e.perms) = 'array' THEN e.perms || COALESCE((
               SELECT jsonb_agg(t.narrow ORDER BY t.narrow)
               FROM (VALUES
    ('store:read', ARRAY['shop:read']),
    ('stock:read', ARRAY['shop:read', 'report:view']),
    ('stock_count:write', ARRAY['shop:write']),
    ('material_request:read', ARRAY['shop:read']),
    ('material_request:write', ARRAY['shop:write'])
               ) AS t(narrow, wider)
               WHERE e.perms ?& t.wider AND NOT e.perms ? t.narrow
             ), '[]'::jsonb)
             ELSE e.perms
           END
         ) AS value
  FROM system_settings ss
  CROSS JOIN LATERAL jsonb_each(
    CASE WHEN jsonb_typeof(ss.value) = 'object' THEN ss.value ELSE '{}'::jsonb END
  ) AS e(role_name, perms)
  WHERE starts_with(ss.key, 'role_permissions_v1:company:')
  GROUP BY ss.id
) AS patched
WHERE s.id = patched.id
  AND s.value IS DISTINCT FROM patched.value;

SELECT set_config('app.allow_unscoped_access', '', false);
