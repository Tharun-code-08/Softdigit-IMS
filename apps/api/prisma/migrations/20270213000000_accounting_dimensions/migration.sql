-- Accounting dimensions (accounting roadmap 2, slice 10.1a): up to five of the company's own ways of slicing the
-- books (project, department, region, ...) besides shop and cost center. Journal entry and recurring journal lines
-- carry a value per dimension; the ledger keeps them in gl_entry_dimensions, written in the posting transaction.
-- Additive only: no existing row changes meaning.

CREATE TABLE IF NOT EXISTS "accounting_dimensions" (
    "id" UUID NOT NULL DEFAULT gen_random_uuid(),
    "company_id" UUID NOT NULL,
    "name" VARCHAR(60) NOT NULL,
    -- Journal lines on income and expense accounts must name a value. Checked when an entry is saved or posted,
    -- so it applies to new entries only; what is already posted is left as it is.
    "required_on_pnl" BOOLEAN NOT NULL DEFAULT false,
    "is_active" BOOLEAN NOT NULL DEFAULT true,
    "sort_order" INTEGER NOT NULL DEFAULT 0,
    "created_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMPTZ(6) NOT NULL,
    "created_by" UUID,
    "updated_by" UUID,
    CONSTRAINT "accounting_dimensions_pkey" PRIMARY KEY ("id"),
    CONSTRAINT "accounting_dimensions_company_id_fkey" FOREIGN KEY ("company_id") REFERENCES "companies"("id") ON DELETE CASCADE ON UPDATE CASCADE
);
CREATE UNIQUE INDEX IF NOT EXISTS "accounting_dimensions_company_id_name_key" ON "accounting_dimensions"("company_id", "name");

CREATE TABLE IF NOT EXISTS "accounting_dimension_values" (
    "id" UUID NOT NULL DEFAULT gen_random_uuid(),
    "company_id" UUID NOT NULL,
    "dimension_id" UUID NOT NULL,
    "code" VARCHAR(30) NOT NULL,
    "name" VARCHAR(120) NOT NULL,
    "is_active" BOOLEAN NOT NULL DEFAULT true,
    "created_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMPTZ(6) NOT NULL,
    "created_by" UUID,
    "updated_by" UUID,
    CONSTRAINT "accounting_dimension_values_pkey" PRIMARY KEY ("id"),
    CONSTRAINT "accounting_dimension_values_company_id_fkey" FOREIGN KEY ("company_id") REFERENCES "companies"("id") ON DELETE CASCADE ON UPDATE CASCADE,
    CONSTRAINT "accounting_dimension_values_dimension_id_fkey" FOREIGN KEY ("dimension_id") REFERENCES "accounting_dimensions"("id") ON DELETE CASCADE ON UPDATE CASCADE
);
CREATE UNIQUE INDEX IF NOT EXISTS "accounting_dimension_values_dimension_id_code_key" ON "accounting_dimension_values"("dimension_id", "code");
-- Lets a ledger row's value be tied to its dimension by a foreign key.
CREATE UNIQUE INDEX IF NOT EXISTS "accounting_dimension_values_id_dimension_id_key" ON "accounting_dimension_values"("id", "dimension_id");
CREATE INDEX IF NOT EXISTS "accounting_dimension_values_company_id_idx" ON "accounting_dimension_values"("company_id");

-- A ledger line's value for a dimension: at most one per dimension. Written with the line, never changed.
CREATE TABLE IF NOT EXISTS "gl_entry_dimensions" (
    "gl_entry_id" UUID NOT NULL,
    "dimension_id" UUID NOT NULL,
    "company_id" UUID NOT NULL,
    "value_id" UUID NOT NULL,
    CONSTRAINT "gl_entry_dimensions_pkey" PRIMARY KEY ("gl_entry_id", "dimension_id"),
    CONSTRAINT "gl_entry_dimensions_company_id_fkey" FOREIGN KEY ("company_id") REFERENCES "companies"("id") ON DELETE CASCADE ON UPDATE CASCADE,
    CONSTRAINT "gl_entry_dimensions_gl_entry_id_fkey" FOREIGN KEY ("gl_entry_id") REFERENCES "gl_entries"("id") ON DELETE CASCADE ON UPDATE CASCADE,
    -- NO ACTION, not CASCADE: a dimension or value the ledger uses cannot be deleted (deleting the company still can).
    CONSTRAINT "gl_entry_dimensions_dimension_id_fkey" FOREIGN KEY ("dimension_id") REFERENCES "accounting_dimensions"("id") ON DELETE NO ACTION ON UPDATE NO ACTION,
    CONSTRAINT "gl_entry_dimensions_value_id_dimension_id_fkey" FOREIGN KEY ("value_id", "dimension_id") REFERENCES "accounting_dimension_values"("id", "dimension_id") ON DELETE NO ACTION ON UPDATE NO ACTION
);
CREATE INDEX IF NOT EXISTS "gl_entry_dimensions_company_id_dimension_id_value_id_idx" ON "gl_entry_dimensions"("company_id", "dimension_id", "value_id");
CREATE INDEX IF NOT EXISTS "gl_entry_dimensions_value_id_dimension_id_idx" ON "gl_entry_dimensions"("value_id", "dimension_id");

-- Journal entry and recurring journal lines: { dimensionId: valueId }.
ALTER TABLE "journal_entry_items" ADD COLUMN IF NOT EXISTS "dimensions" JSONB NOT NULL DEFAULT '{}';
ALTER TABLE "recurring_journal_lines" ADD COLUMN IF NOT EXISTS "dimensions" JSONB NOT NULL DEFAULT '{}';

-- Ledger dimensions are history, as the lines they belong to: no edits, no deletes (but the cascade from deleting
-- the company), and added only in the transaction that created the line's voucher, for a value of the same company.
DROP TRIGGER IF EXISTS gl_entry_dimensions_immutable ON "gl_entry_dimensions";
CREATE TRIGGER gl_entry_dimensions_immutable BEFORE UPDATE OR DELETE ON "gl_entry_dimensions"
  FOR EACH ROW EXECUTE FUNCTION gl_ledger_immutable();
DROP TRIGGER IF EXISTS gl_entry_dimensions_no_truncate ON "gl_entry_dimensions";
CREATE TRIGGER gl_entry_dimensions_no_truncate BEFORE TRUNCATE ON "gl_entry_dimensions"
  FOR EACH STATEMENT EXECUTE FUNCTION gl_ledger_immutable();

CREATE OR REPLACE FUNCTION gl_entry_dimension_before_insert() RETURNS trigger
LANGUAGE plpgsql AS $$
DECLARE
  entry_row record;
BEGIN
  SELECT e.company_id, v.created_txid INTO entry_row
  FROM gl_entries e JOIN gl_vouchers v ON v.id = e.voucher_id
  WHERE e.id = NEW.gl_entry_id;
  IF NOT FOUND OR entry_row.company_id <> NEW.company_id THEN
    RAISE EXCEPTION 'ACCOUNTING_COMPANY_MISMATCH: the ledger line is not in this company' USING ERRCODE = 'P0001';
  END IF;
  IF entry_row.created_txid <> txid_current() THEN
    RAISE EXCEPTION 'ACCOUNTING_VOUCHER_CLOSED: dimensions can only be added in the transaction that posted the line'
      USING ERRCODE = 'P0001';
  END IF;
  IF NOT EXISTS (SELECT 1 FROM accounting_dimension_values d WHERE d.id = NEW.value_id AND d.company_id = NEW.company_id) THEN
    RAISE EXCEPTION 'ACCOUNTING_COMPANY_MISMATCH: the dimension value is not in this company' USING ERRCODE = 'P0001';
  END IF;
  RETURN NEW;
END;
$$;

DROP TRIGGER IF EXISTS gl_entry_dimensions_before_insert ON "gl_entry_dimensions";
CREATE TRIGGER gl_entry_dimensions_before_insert BEFORE INSERT ON "gl_entry_dimensions"
  FOR EACH ROW EXECUTE FUNCTION gl_entry_dimension_before_insert();

DO $$
DECLARE
  unscoped constant text := 'current_setting(''app.allow_unscoped_access'', true) = ''true''';
  company constant text := '(NULLIF(current_setting(''app.current_company_id'', true), ''''))::uuid';
  cond text := format('(%s OR company_id = %s)', unscoped, company);
  t text;
BEGIN
  FOREACH t IN ARRAY ARRAY['accounting_dimensions', 'accounting_dimension_values', 'gl_entry_dimensions'] LOOP
    EXECUTE format('ALTER TABLE %I ENABLE ROW LEVEL SECURITY', t);
    EXECUTE format('DROP POLICY IF EXISTS %I ON %I', 'rls_' || t || '_company', t);
    EXECUTE format('CREATE POLICY %I ON %I USING %s WITH CHECK %s', 'rls_' || t || '_company', t, cond, cond);
    EXECUTE format('ALTER TABLE %I FORCE ROW LEVEL SECURITY', t);
  END LOOP;
END $$;
