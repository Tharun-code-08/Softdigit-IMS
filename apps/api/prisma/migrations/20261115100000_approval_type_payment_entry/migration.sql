-- Approval requests for payment entries at or above the payment approval
-- threshold (accounting roadmap slice 3.1). An enum value cannot be used in the
-- transaction that adds it, so this migration holds only this statement.
ALTER TYPE "ApprovalType" ADD VALUE IF NOT EXISTS 'PAYMENT_ENTRY';
