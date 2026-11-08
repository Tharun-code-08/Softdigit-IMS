-- Tenant isolation for tables with no tenant key of their own (#238): line items
-- and other child rows, the stock-transfer tables, and the two tables that call
-- their company tenant_id. Same fail-closed form as the other tenant tables
-- (20261027100000_fail_closed_tenant_rls): a row is visible or writable only
-- inside its own company's context, or with explicit unscoped (system) access.
-- FORCE applies the policy to the table owner too.
DO $$
DECLARE
  unscoped constant text := 'current_setting(''app.allow_unscoped_access'', true) = ''true''';
  company constant text := '(NULLIF(current_setting(''app.current_company_id'', true), ''''))::uuid';
  t text;
  rec record;
  cond text;
BEGIN
  -- The company under another column name.
  FOREACH t IN ARRAY ARRAY['pdf_jobs', 'document_registry'] LOOP
    cond := format('(%s OR tenant_id = %s)', unscoped, company);
    EXECUTE format('ALTER TABLE %I ENABLE ROW LEVEL SECURITY', t);
    EXECUTE format('DROP POLICY IF EXISTS rls_%1$s_company ON %1$I', t);
    EXECUTE format('CREATE POLICY rls_%1$s_company ON %1$I USING %2$s WITH CHECK %2$s', t, cond);
    EXECUTE format('ALTER TABLE %I FORCE ROW LEVEL SECURITY', t);
  END LOOP;

  -- A transfer moves stock between two shops of one company
  -- (StockTransfersService.assertSameCompanyShops): both must be the current company's.
  cond := format(
    '(%1$s OR (EXISTS (SELECT 1 FROM shops s WHERE s.id = stock_transfer_header.from_shop_id AND s.company_id = %2$s)'
      ' AND EXISTS (SELECT 1 FROM shops s WHERE s.id = stock_transfer_header.to_shop_id AND s.company_id = %2$s)))',
    unscoped, company);
  ALTER TABLE stock_transfer_header ENABLE ROW LEVEL SECURITY;
  DROP POLICY IF EXISTS rls_stock_transfer_header_company ON stock_transfer_header;
  EXECUTE format('CREATE POLICY rls_stock_transfer_header_company ON stock_transfer_header USING %1$s WITH CHECK %1$s', cond);
  ALTER TABLE stock_transfer_header FORCE ROW LEVEL SECURITY;

  -- Child rows: visible or writable only when their parent row is. The parent's
  -- own policy applies inside the subquery, so a child follows its parent's
  -- ownership (company or shop) without a copy of the tenant key. Every foreign
  -- key here is NOT NULL. Parents come before their own children.
  FOR rec IN SELECT * FROM (VALUES
    ('agent_task_steps', 'task_id', 'agent_tasks'),
    ('approval_comments', 'approval_id', 'approval_requests'),
    ('approval_escalations', 'approval_id', 'approval_requests'),
    ('contract_items', 'contract_id', 'contract_header'),
    ('customer_return_items', 'return_id', 'customer_returns'),
    ('email_sender_verifications', 'sender_id', 'email_sender_identities'),
    ('eway_bill_items', 'eway_bill_id', 'eway_bills'),
    ('goods_issue_items', 'gi_header_id', 'goods_issue_header'),
    ('goods_issue_item_lots', 'gi_item_id', 'goods_issue_items'),
    ('goods_receipt_items', 'gr_header_id', 'goods_receipt_header'),
    ('inventory_lot_alerts', 'lot_id', 'inventory_lots'),
    ('messages', 'conversation_id', 'conversations'),
    ('po_cancel_verifications', 'po_id', 'purchase_order_header'),
    ('purchase_order_items', 'po_header_id', 'purchase_order_header'),
    ('rfq_items', 'rfq_header_id', 'rfq_header'),
    ('rfq_suppliers', 'rfq_id', 'rfq_header'),
    ('sales_order_items', 'so_header_id', 'sales_order_header'),
    ('sales_quote_items', 'quote_header_id', 'sales_quote_header'),
    ('stock_count_items', 'session_id', 'stock_count_sessions'),
    ('stock_transfer_items', 'transfer_id', 'stock_transfer_header'),
    ('stock_transfer_item_lots', 'transfer_item_id', 'stock_transfer_items'),
    ('stock_transfer_status_history', 'transfer_id', 'stock_transfer_header'),
    ('supplier_bank_accounts', 'supplier_id', 'suppliers'),
    ('supplier_bill_items', 'bill_header_id', 'supplier_bill_header'),
    ('supplier_contacts', 'supplier_id', 'suppliers'),
    ('supplier_quote_items', 'quote_header_id', 'supplier_quote_header'),
    ('supplier_return_images', 'return_id', 'supplier_returns'),
    ('supplier_return_items', 'return_id', 'supplier_returns')
  ) AS v(child, fk, parent) LOOP
    cond := format('(%s OR EXISTS (SELECT 1 FROM %I p WHERE p.id = %I.%I))', unscoped, rec.parent, rec.child, rec.fk);
    EXECUTE format('ALTER TABLE %I ENABLE ROW LEVEL SECURITY', rec.child);
    EXECUTE format('DROP POLICY IF EXISTS rls_%1$s_company ON %1$I', rec.child);
    EXECUTE format('CREATE POLICY rls_%1$s_company ON %1$I USING %2$s WITH CHECK %2$s', rec.child, cond);
    EXECUTE format('ALTER TABLE %I FORCE ROW LEVEL SECURITY', rec.child);
  END LOOP;
END $$;
