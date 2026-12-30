-- CRM step 1 (#1091): who may use leads. Production gets role permissions from migrations, not the seed, so this
-- mirrors prisma/seed.ts: Owner and Admin everything, Sales its own leads, customers and quotations from them.
-- A company's own list for Sales (system_settings, key role_permissions_v1:company:<id>) gets the same four, because
-- an edited list replaces the shared one. API keys get nothing. The module is off by default, so nobody sees a change.
-- Data only, and idempotent. Rollback: none needed; older code ignores permission names it does not know.
UPDATE roles r
SET permissions = r.permissions || missing.perms,
    updated_at = now()
FROM (
  SELECT ro.id, jsonb_agg(g.permission ORDER BY g.permission) AS perms
  FROM roles ro
  JOIN (
    SELECT role_name, permission
    FROM (VALUES ('OWNER'), ('ADMIN')) AS o(role_name)
    CROSS JOIN (VALUES
      ('crm_lead:read'), ('crm_lead:write'), ('crm_lead:convert'), ('crm_lead:quote'), ('crm_lead:manage'),
      ('crm_lead:company'), ('crm_lead:import'), ('crm_lead:export'), ('crm_config:write')
    ) AS p(permission)
    UNION ALL
    SELECT 'SALES', permission
    FROM (VALUES ('crm_lead:read'), ('crm_lead:write'), ('crm_lead:convert'), ('crm_lead:quote')) AS p(permission)
  ) AS g ON g.role_name = ro.name::text AND NOT ro.permissions ? g.permission
  WHERE jsonb_typeof(ro.permissions) = 'array'
  GROUP BY ro.id
) AS missing
WHERE r.id = missing.id;

UPDATE system_settings s
SET value = jsonb_set(s.value, '{SALES}', (s.value -> 'SALES') || missing.perms),
    updated_at = now()
FROM (
  SELECT ss.id, jsonb_agg(p.permission ORDER BY p.permission) AS perms
  FROM system_settings ss
  JOIN (VALUES ('crm_lead:read'), ('crm_lead:write'), ('crm_lead:convert'), ('crm_lead:quote')) AS p(permission)
    ON NOT (ss.value -> 'SALES') ? p.permission
  WHERE starts_with(ss.key, 'role_permissions_v1:company:')
    AND jsonb_typeof(ss.value) = 'object'
    AND jsonb_typeof(ss.value -> 'SALES') = 'array'
  GROUP BY ss.id
) AS missing
WHERE s.id = missing.id;
