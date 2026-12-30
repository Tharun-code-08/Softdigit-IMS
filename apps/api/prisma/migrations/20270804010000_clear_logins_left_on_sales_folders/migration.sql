-- A login on a folder of sales persons now leads that team and sees its leads (#1091). Until now no screen
-- showed or used a login on a folder, so one that is there was left over from before the folder was a folder.
SELECT set_config('app.allow_unscoped_access', 'true', false);
UPDATE "sales_persons" SET "user_id" = NULL WHERE "is_group" AND "user_id" IS NOT NULL;
SELECT set_config('app.allow_unscoped_access', 'false', false);
