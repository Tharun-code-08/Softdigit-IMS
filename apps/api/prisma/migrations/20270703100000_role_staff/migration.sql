-- Staff logins (HR step 2): people who use only the HR app. An enum value cannot be used in the
-- transaction that adds it, so its role row comes in a later migration,
-- together with the first way to give such a login. Until then no company has the role.
ALTER TYPE "RoleName" ADD VALUE IF NOT EXISTS 'STAFF';
