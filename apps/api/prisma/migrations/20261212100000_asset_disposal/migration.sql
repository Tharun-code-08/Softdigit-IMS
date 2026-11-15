-- Fixed assets (accounting roadmap slice 7.1b): disposal (an asset sold or scrapped, with its gain or loss), and what
-- the Income Tax depreciation report needs: a rate per category (the block's rate) and, for an asset older than the
-- books, its written-down value brought forward. Income Tax depreciation is a report only; nothing is posted for it.

DO $$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_type WHERE typname = 'AssetDisposalKind') THEN
    CREATE TYPE "AssetDisposalKind" AS ENUM ('SALE', 'SCRAP');
  END IF;
END $$;

ALTER TABLE asset_categories ADD COLUMN IF NOT EXISTS income_tax_rate DECIMAL(5,2);

ALTER TABLE fixed_assets ADD COLUMN IF NOT EXISTS income_tax_opening_wdv DECIMAL(16,2);
ALTER TABLE fixed_assets ADD COLUMN IF NOT EXISTS disposal_date DATE;
ALTER TABLE fixed_assets ADD COLUMN IF NOT EXISTS disposal_kind "AssetDisposalKind";
ALTER TABLE fixed_assets ADD COLUMN IF NOT EXISTS disposal_proceeds DECIMAL(16,2);
ALTER TABLE fixed_assets ADD COLUMN IF NOT EXISTS disposal_gain_loss DECIMAL(16,2);
ALTER TABLE fixed_assets ADD COLUMN IF NOT EXISTS disposal_account_id UUID;
ALTER TABLE fixed_assets ADD COLUMN IF NOT EXISTS disposal_voucher_id UUID;
ALTER TABLE fixed_assets ADD COLUMN IF NOT EXISTS disposal_remarks TEXT;

DO $$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'fixed_assets_disposal_account_id_fkey') THEN
    ALTER TABLE fixed_assets ADD CONSTRAINT "fixed_assets_disposal_account_id_fkey" FOREIGN KEY ("disposal_account_id") REFERENCES "gl_accounts"("id") ON DELETE NO ACTION ON UPDATE CASCADE;
  END IF;
END $$;
