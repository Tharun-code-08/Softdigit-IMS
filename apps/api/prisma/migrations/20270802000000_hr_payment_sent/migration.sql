-- A payment that the bank has, or may have. In a migration of its own: a new value cannot be used in the transaction that adds it.
-- Down: the value stays in the type; no row has it after the rows of hr_bank_attempts are settled.
ALTER TYPE "HrPaymentState" ADD VALUE IF NOT EXISTS 'SENT';
