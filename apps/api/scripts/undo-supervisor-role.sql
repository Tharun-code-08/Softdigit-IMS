-- Only for going back to a version without the Supervisor role (before migration 20270825000100_supervisor_role). That code
-- cannot read a roles row with this name. Run it with psql -1 (one transaction) while the API is stopped, then start the
-- older version.
--
-- No older role is as narrow: each of them opens bills. So supervisors are not given another way in: their membership is
-- suspended, and the Owner gives them a role and switches them on again. The narrow permission names may stay in the role
-- lists, because older code ignores names it does not know.
SELECT set_config('app.allow_unscoped_access', 'true', true);

DELETE FROM user_invitations WHERE consumed_at IS NULL AND role_id = (SELECT id FROM roles WHERE name = 'SUPERVISOR');

UPDATE user_invitations SET role_id = (SELECT id FROM roles WHERE name = 'EMPLOYEE')
WHERE role_id = (SELECT id FROM roles WHERE name = 'SUPERVISOR');

UPDATE company_memberships SET role_id = (SELECT id FROM roles WHERE name = 'EMPLOYEE'),
    status = CASE WHEN status = 'ACTIVE' THEN 'SUSPENDED' ELSE status END
WHERE role_id = (SELECT id FROM roles WHERE name = 'SUPERVISOR');

UPDATE user_shop_access SET role_id = NULL WHERE role_id = (SELECT id FROM roles WHERE name = 'SUPERVISOR');

UPDATE users SET role_id = (SELECT id FROM roles WHERE name = 'EMPLOYEE')
WHERE role_id = (SELECT id FROM roles WHERE name = 'SUPERVISOR');

DELETE FROM roles WHERE name = 'SUPERVISOR';

-- So that the next release with the role makes its row again, with the till.
DELETE FROM _prisma_migrations WHERE migration_name IN ('20270825000100_supervisor_role', '20270826000000_till_permission');
