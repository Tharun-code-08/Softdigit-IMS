-- Bank rules (accounting roadmap slice 5.2b).
--
-- Statement lines the books will not otherwise have (bank charges, interest, standing transfers) are recorded as bank
-- journals, or set aside, by rules matching their words, side and amount. A statement line remembers the rule that
-- handled it.

DO $$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_type WHERE typname = 'BankRuleSide') THEN
    CREATE TYPE "BankRuleSide" AS ENUM ('ANY', 'IN', 'OUT');
  END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_type WHERE typname = 'BankRuleAction') THEN
    CREATE TYPE "BankRuleAction" AS ENUM ('JOURNAL', 'IGNORE');
  END IF;
END $$;

CREATE TABLE IF NOT EXISTS "bank_matching_rules" (
    "id" UUID NOT NULL DEFAULT gen_random_uuid(),
    "company_id" UUID NOT NULL,
    "bank_account_id" UUID,
    "name" VARCHAR(100) NOT NULL,
    "priority" INTEGER NOT NULL DEFAULT 100,
    "is_active" BOOLEAN NOT NULL DEFAULT true,
    "side" "BankRuleSide" NOT NULL DEFAULT 'ANY',
    "match_text" VARCHAR(300) NOT NULL,
    "amount_min" DECIMAL(16,2),
    "amount_max" DECIMAL(16,2),
    "action" "BankRuleAction" NOT NULL,
    "account_id" UUID,
    "shop_id" UUID,
    "remarks" VARCHAR(500),
    "times_applied" INTEGER NOT NULL DEFAULT 0,
    "last_applied_at" TIMESTAMPTZ(6),
    "created_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "created_by" UUID,
    CONSTRAINT "bank_matching_rules_pkey" PRIMARY KEY ("id"),
    CONSTRAINT "bank_matching_rules_company_id_fkey" FOREIGN KEY ("company_id") REFERENCES "companies"("id") ON DELETE CASCADE ON UPDATE CASCADE,
    CONSTRAINT "bank_matching_rules_bank_account_id_fkey" FOREIGN KEY ("bank_account_id") REFERENCES "company_bank_accounts"("id") ON DELETE CASCADE ON UPDATE CASCADE,
    CONSTRAINT "bank_matching_rules_account_id_fkey" FOREIGN KEY ("account_id") REFERENCES "gl_accounts"("id") ON DELETE NO ACTION ON UPDATE CASCADE,
    CONSTRAINT "bank_matching_rules_shop_id_fkey" FOREIGN KEY ("shop_id") REFERENCES "shops"("id") ON DELETE SET NULL ON UPDATE CASCADE
);
CREATE INDEX IF NOT EXISTS "bank_matching_rules_company_id_is_active_idx" ON "bank_matching_rules"("company_id", "is_active");

ALTER TABLE "bank_transactions" ADD COLUMN IF NOT EXISTS "rule_id" UUID;
DO $$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'bank_transactions_rule_id_fkey') THEN
    ALTER TABLE "bank_transactions" ADD CONSTRAINT "bank_transactions_rule_id_fkey" FOREIGN KEY ("rule_id") REFERENCES "bank_matching_rules"("id") ON DELETE SET NULL ON UPDATE CASCADE;
  END IF;
END $$;
CREATE INDEX IF NOT EXISTS "bank_transactions_rule_id_idx" ON "bank_transactions"("rule_id");

-- Fail-closed tenant isolation, as for the other company tables.
DO $$
DECLARE
  unscoped constant text := 'current_setting(''app.allow_unscoped_access'', true) = ''true''';
  company constant text := '(NULLIF(current_setting(''app.current_company_id'', true), ''''))::uuid';
  cond text := format('(%s OR company_id = %s)', unscoped, company);
BEGIN
  EXECUTE 'ALTER TABLE bank_matching_rules ENABLE ROW LEVEL SECURITY';
  EXECUTE 'DROP POLICY IF EXISTS rls_bank_matching_rules_company ON bank_matching_rules';
  EXECUTE format('CREATE POLICY rls_bank_matching_rules_company ON bank_matching_rules USING %s WITH CHECK %s', cond, cond);
  EXECUTE 'ALTER TABLE bank_matching_rules FORCE ROW LEVEL SECURITY';
END $$;
