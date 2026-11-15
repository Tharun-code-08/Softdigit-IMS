import type { GlAccountType } from '@prisma/client';
import { CHART_TEMPLATES } from '../chart/chart-of-accounts.service';
import { flattenChartTemplate } from '../chart/templates/chart-template';

/**
 * Template accounts that automatic posting (phase 2 onwards) and period end
 * resolve by key. Before activation each must exist as an active, unfrozen,
 * postable account of its template type; after activation it cannot be
 * deactivated or retyped, so a goods receipt is never blocked by configuration.
 */
export const REQUIRED_ACCOUNT_KEYS = [
  'debtors',
  // Realized exchange gain or loss on receipts and payments for foreign-currency documents (6.1b, 6.1c).
  'exchange_gain_loss',
  // Unrealized: the revaluation of open foreign-currency documents at a closing rate (6.2).
  'unrealized_exchange_gain_loss',
  // Where a service billed or bought ahead of its period waits until it is recognized (6.4).
  'deferred_revenue',
  'deferred_expense',
  'creditors',
  'cash',
  'stock_in_hand',
  'stock_received_not_billed',
  'cost_of_goods_sold',
  'stock_adjustment',
  'stock_damage',
  'purchase_variance',
  'sales',
  'sales_returns',
  'output_cgst',
  'output_sgst',
  'output_igst',
  'output_cess',
  'input_cgst',
  'input_sgst',
  'input_igst',
  'input_cess',
  // Reverse charge: the buyer's own GST liability, and the input credit it earns.
  'output_cgst_rcm',
  'output_sgst_rcm',
  'output_igst_rcm',
  'input_cgst_rcm',
  'input_sgst_rcm',
  'input_igst_rcm',
  // TDS deducted from suppliers' bills, owed to the government.
  'tds_payable',
  'round_off',
  'cash_short_over',
  'customer_advances',
  'supplier_advances',
  'write_off',
  'temporary_opening',
  'retained_earnings',
] as const;

export type RequiredAccountKey = (typeof REQUIRED_ACCOUNT_KEYS)[number];

const REQUIRED = new Set<string>(REQUIRED_ACCOUNT_KEYS);

export function isRequiredAccountKey(key: string | null | undefined): boolean {
  return Boolean(key && REQUIRED.has(key));
}

/** The account type a required key has in a chart template (null when the template leaves it untyped). */
export function requiredAccountTypes(templateKey: string): Map<string, GlAccountType | null> {
  const template = CHART_TEMPLATES[templateKey];
  const out = new Map<string, GlAccountType | null>();
  if (!template) return out;
  for (const account of flattenChartTemplate(template)) {
    if (account.key && REQUIRED.has(account.key)) out.set(account.key, account.type);
  }
  return out;
}

/** PAN: five letters, four digits, a letter. */
export function isValidPan(raw: string | null | undefined): boolean {
  return /^[A-Z]{5}[0-9]{4}[A-Z]$/.test((raw ?? '').trim().toUpperCase());
}
