-- Company-wide finance role (accounting roadmap slice 0.7). An enum value cannot
-- be used in the transaction that adds it, so its role row and grants are in
-- the next migration. Old code never assigns this role.
ALTER TYPE "RoleName" ADD VALUE IF NOT EXISTS 'ACCOUNTANT';
