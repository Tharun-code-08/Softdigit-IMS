import { readdirSync, readFileSync, statSync } from 'fs';
import { join, relative, resolve } from 'path';

/**
 * Every route that creates a document the trial caps names it with @TrialDocumentCap. This lists them, so a new
 * document route is a deliberate edit here and cannot slip past the trial's caps unnoticed. (The assistant's create
 * tools call SubscriptionService.assertTrialDocumentCap for the same kinds.)
 */
const EXPECTED: Record<string, string[]> = {
  'modules/accounting/accounting.controller.ts': ['fiscal_years'],
  'modules/accounting/banking/bank-accounts.controller.ts': ['bank_accounts'],
  'modules/accounting/journals/journal-entries.controller.ts': ['journal_entries'],
  'modules/accounting/payment-entries/payment-entries.controller.ts': ['payments'],
  'modules/invoices/credit-notes.controller.ts': ['invoices'],
  'modules/invoices/invoices.controller.ts': ['invoices'],
  'modules/payments/payments.controller.ts': ['payments'],
  'modules/pos/pos.controller.ts': ['invoices'],
  'modules/purchase-orders/purchase-orders.controller.ts': ['purchase_orders'],
  'modules/returns/returns.controller.ts': ['invoices'],
  'modules/sales-orders/sales-orders.controller.ts': ['sales_orders'],
  'modules/supplier-bills/supplier-bills.controller.ts': ['supplier_bills', 'supplier_bills'],
  'modules/supplier-payments/supplier-payments.controller.ts': ['payments'],
};

function controllers(dir: string, out: string[] = []): string[] {
  for (const name of readdirSync(dir)) {
    const full = join(dir, name);
    if (statSync(full).isDirectory()) controllers(full, out);
    else if (name.endsWith('.controller.ts')) out.push(full);
  }
  return out;
}

describe('@TrialDocumentCap route table', () => {
  const root = resolve(__dirname, '../..');
  const found: Record<string, string[]> = {};
  for (const file of controllers(root)) {
    const kinds = [...readFileSync(file, 'utf8').matchAll(/@TrialDocumentCap\('(\w+)'\)/g)].map((m) => m[1]);
    if (kinds.length) found[relative(root, file).replace(/\\/g, '/')] = kinds;
  }

  it('is exactly the list above', () => {
    expect(found).toEqual(EXPECTED);
  });

  it('covers every kind the trial caps, so none is counted but never enforced', () => {
    const covered = new Set(Object.values(EXPECTED).flat());
    expect([...covered].sort()).toEqual(['bank_accounts', 'fiscal_years', 'invoices', 'journal_entries', 'payments', 'purchase_orders', 'sales_orders', 'supplier_bills']);
  });
});
