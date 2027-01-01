import type { FieldErrors } from '@/lib/errors';

/**
 * Lines of a supplier bill without a goods receipt (an expense, a service, an asset) as typed on the phone, and the
 * request the server takes (mobile 2.4, Q3). GST, TDS and totals come from the server's preview.
 */
export type BillLineDraft = {
  key: string;
  description: string;
  /** The expense or asset account it is charged to (from GET supplier-bills/accounts). */
  accountId: string;
  accountLabel: string;
  quantity: string;
  unitCost: string;
  /** GST % the supplier charged (one of GST_RATES of lib/gst). */
  gstRate: string;
};

/** What the form marks in a line, in the server's words (`lines` of hooks/use-create-form). */
export const BILL_LINE_MARKS = ['description', 'accountId', 'quantity', 'unitCost', 'gstRate'] as const;

export type BillItem = { description: string; accountId?: string; quantity: number; unitCost: number; gstRate: number };

const decimal = (value: string): number | null => {
  const text = value.trim().replace(/,/g, '');
  if (!text) return null;
  if (!/^\d+(\.\d+)?$/.test(text)) return Number.NaN;
  return Number(text);
};

export function newBillLine(key: string): BillLineDraft {
  return { key, description: '', accountId: '', accountLabel: '', quantity: '1', unitCost: '', gstRate: '18' };
}

/** What is wrong in the lines, all of it at once, for their marks. The same rules as `billItems`. */
export function billLineProblems(lines: readonly BillLineDraft[], requireAccounts: boolean): FieldErrors {
  const isBad = (value: number | null) => value === null || !Number.isFinite(value);
  return Object.fromEntries(lines.flatMap(({ description, accountId, quantity, unitCost, gstRate }, index) => {
    const count = decimal(quantity);
    const found: [string, string | false][] = [
      ['description', !description.trim() && 'Say what it is for'],
      ['accountId', requireAccounts && !accountId && 'Choose the account it is charged to'],
      ['quantity', (isBad(count) || Number(count) <= 0) && 'Enter a quantity greater than 0'],
      ['unitCost', isBad(decimal(unitCost)) && 'Enter the amount'],
      ['gstRate', isBad(decimal(gstRate)) && 'Choose the GST rate'],
    ];
    return found.flatMap(([field, said]) => (said ? [[`lines.${index}.${field}`, said]] : []));
  }));
}

/** The items to send, or the first problem to fix. Once the books are active every line names its account. */
export function billItems(lines: BillLineDraft[], requireAccounts: boolean): { items: BillItem[]; problem: null } | { items: null; problem: string } {
  if (lines.length === 0) return { items: null, problem: 'Add at least one line.' };
  const items: BillItem[] = [];
  for (const [index, line] of lines.entries()) {
    const at = `Line ${index + 1}`;
    const description = line.description.trim();
    if (!description) return { items: null, problem: `${at}: describe what it is for.` };
    if (requireAccounts && !line.accountId) return { items: null, problem: `${at} (${description}): choose the account it is charged to.` };
    const quantity = decimal(line.quantity);
    if (quantity === null || !Number.isFinite(quantity) || quantity <= 0) return { items: null, problem: `${at} (${description}): enter a quantity greater than 0.` };
    const cost = decimal(line.unitCost);
    if (cost === null || !Number.isFinite(cost)) return { items: null, problem: `${at} (${description}): enter the amount.` };
    const rate = decimal(line.gstRate);
    if (rate === null || !Number.isFinite(rate)) return { items: null, problem: `${at} (${description}): choose the GST rate.` };
    items.push({ description, ...(line.accountId ? { accountId: line.accountId } : {}), quantity, unitCost: cost, gstRate: rate });
  }
  return { items, problem: null };
}

/** What is still owed to the supplier, as the server counts it: total less payments, returns debited and TDS. */
export function billToPay(bill: { totalValue: number; paidValue: number; debitedValue: number; tdsAmount: number }): number {
  return Math.max(0, Math.round((bill.totalValue - bill.paidValue - bill.debitedValue - bill.tdsAmount) * 100) / 100);
}

/** Who the bill is from: a one-time seller by their own name, not the shared "One Time Supplier" record. */
export function billSupplierName(bill: { supplier?: { supplierName: string } | null; purchaseOrder?: { oneTimeSupplierName?: string | null } | null }): string {
  return bill.purchaseOrder?.oneTimeSupplierName?.trim() || bill.supplier?.supplierName || 'Supplier';
}

/** What was typed against the lines of a goods receipt, by their ids: the supplier's price, and the GST rate they charged. */
export type ReceiptLineEntries = { prices: Record<string, string>; rates: Record<string, string> };
export type ReceiptBillLine = { grItemId: string; unitCost?: number; gstRate?: number };

/** Only the lines where something was typed: the rest stay at the receipt's rate, and at the GST that the server finds itself. */
export function receiptBillLines({ prices, rates }: ReceiptLineEntries): ReceiptBillLine[] {
  const ids = [...new Set([...Object.keys(prices), ...Object.keys(rates)])];
  return ids.flatMap((grItemId) => {
    const unitCost = decimal(prices[grItemId] ?? '');
    const gstRate = decimal(rates[grItemId] ?? '');
    return unitCost === null && gstRate === null ? [] : [{ grItemId, ...(unitCost === null ? {} : { unitCost }), ...(gstRate === null ? {} : { gstRate }) }];
  });
}
/** The prices that are no number, by the field of the form that holds them: { 'prices.<id>': '…' }. */
export const receiptPriceProblems = ({ prices }: ReceiptLineEntries): FieldErrors =>
  Object.fromEntries(Object.entries(prices).filter(([, typed]) => Number.isNaN(decimal(typed))).map(([id]) => [`prices.${id}`, 'Enter the supplier’s price as a number']));
