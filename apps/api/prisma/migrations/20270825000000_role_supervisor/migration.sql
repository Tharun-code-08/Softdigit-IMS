-- Supervisor of a guest house: stock and buying, and nothing of sales. An enum value cannot be used in the transaction
-- that adds it, so the role row and its permissions are in the next migration. Older code never gives this role.
ALTER TYPE "RoleName" ADD VALUE IF NOT EXISTS 'SUPERVISOR';
