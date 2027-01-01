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
  /** GST % the supplier charged (one of GST_RATES). */
  gstRate: string;
};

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

/**
 * The supplier's own prices on a bill from a goods receipt: only the lines where one was typed (the rest stay at
 * the receipt's rate), or the first problem.
 */
export function receiptBillLines(prices: Record<string, string>, labels: Record<string, string> = {}): { lines: { grItemId: string; unitCost: number }[]; problem: null } | { lines: null; problem: string } {
  const lines: { grItemId: string; unitCost: number }[] = [];
  for (const [grItemId, typed] of Object.entries(prices)) {
    const cost = decimal(typed);
    if (cost === null) continue;
    if (!Number.isFinite(cost)) return { lines: null, problem: `${labels[grItemId] ?? 'A line'}: enter the supplier’s price as a number.` };
    lines.push({ grItemId, unitCost: cost });
  }
  return { lines, problem: null };
}
