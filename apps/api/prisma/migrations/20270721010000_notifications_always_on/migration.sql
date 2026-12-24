-- The module Notifications is always on. Published versions are read that way (docs/config-compatibility.md), but a draft
-- is compiled as it is, and an "off" in one refuses every later publish of its company. So the switch goes back to the
-- default in the drafts, for companies and for shops. The other settings in them stay.
-- Data only, and it can run again. Rollback: none needed; an older release reads an empty switch as on.

-- tenant_module_configs has forced row-level security: reach every company's rows for this change only.
SELECT set_config('app.allow_unscoped_access', 'true', false);

UPDATE "tenant_module_configs"
SET "enabled" = NULL, "revision" = "revision" + 1, "updated_at" = now()
WHERE "module_key" = 'notifications' AND "enabled" IS FALSE;

SELECT set_config('app.allow_unscoped_access', '', false);
