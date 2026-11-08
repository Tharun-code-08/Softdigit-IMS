-- E24 (#202): record which application release published each config version.
-- Adding a nullable column rewrites no rows, so the immutability trigger on
-- config_versions is not involved; existing versions keep NULL (release unknown).
ALTER TABLE "config_versions" ADD COLUMN "app_version" TEXT;
