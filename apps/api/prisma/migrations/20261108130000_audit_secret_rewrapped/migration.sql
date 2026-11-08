-- #195: re-sealing a tenant secret under a new vault master key is audited.
ALTER TYPE "AuditAction" ADD VALUE IF NOT EXISTS 'SECRET_REWRAPPED';
