-- #195: running a connector execution again is audited.
ALTER TYPE "AuditAction" ADD VALUE IF NOT EXISTS 'CONNECTOR_RETRIED';
