-- Every shop has somewhere to receive stock. A goods receipt line needs a storage location, and shops made by the
-- free trial (and some made by hand) had none, so nothing could be received until one was made on the website.
-- New shops now get one when they are created; this gives one to each existing shop that has none.

-- The table forces row-level security: this reads and writes every company's rows.
SELECT set_config('app.allow_unscoped_access', 'true', false);

INSERT INTO "storage_locations" ("id", "shop_id", "code", "name", "description", "is_active", "created_at", "updated_at")
SELECT gen_random_uuid(), s."id", 'MAIN', 'Main store', 'Made for receiving stock: the shop had no storage location', true, now(), now()
FROM "shops" s
WHERE NOT EXISTS (SELECT 1 FROM "storage_locations" l WHERE l."shop_id" = s."id");

-- Back to scoped access for whatever runs next on this connection.
SELECT set_config('app.allow_unscoped_access', '', false);
