-- Numbering series that restart with the financial year (e.g. INV-2026-27-00001).
-- An enum value must be added outside any transaction that uses it, so this
-- migration holds only this statement. Old code never writes or reads it.
ALTER TYPE "DocumentSeriesRestart" ADD VALUE IF NOT EXISTS 'FISCAL_YEAR';
