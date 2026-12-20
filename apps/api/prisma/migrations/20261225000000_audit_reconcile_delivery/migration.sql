-- PR-9 (release-gate hardening): audit action for explicit delivery
-- reconciliation — every reconcile decision (delivered / not delivered) must
-- be attributable to an operator with a required reason.

ALTER TYPE "AuditAction" ADD VALUE IF NOT EXISTS 'RECONCILE_DELIVERY';
