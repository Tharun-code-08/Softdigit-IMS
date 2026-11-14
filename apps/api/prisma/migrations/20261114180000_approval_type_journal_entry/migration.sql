-- Approval requests for journal entries at or above the approval threshold
-- (accounting roadmap slice 1.4). An enum value cannot be used in the
-- transaction that adds it, so this migration holds only this statement.
ALTER TYPE "ApprovalType" ADD VALUE IF NOT EXISTS 'JOURNAL_ENTRY';
