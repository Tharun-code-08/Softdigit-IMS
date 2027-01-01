/**
 * A customer return that starts from a bill, and money handed back for one. The server works out every price, tax and
 * total; the phone checks only what it can see, and never asks for more than a line was billed at. Pure rules, tested
 * in bill-return.test.ts.
 */
import { parseAmount } from '@/lib/payment-form';
import { parseQuantity } from '@/lib/quantity';
import { serialProblem } from '@/lib/serials';

export type ReturnCondition = 'SELLABLE' | 'DAMAGED';

export const RETURN_CONDITIONS: { value: ReturnCondition; label: string }[] = [
  { value: 'SELLABLE', label: 'Back to stock' },
  { value: 'DAMAGED', label: 'Damaged' },
];

export type ReturnableLine = {
  billLineNo: number;
  productId: string;
  productCode: string;
  description: string;
  uom: string;
  isService: boolean;
  sold: number;
  returned: number;
  remaining: number;
  /** The most a unit can be credited at, on the bill's own price basis. */
  netUnitPrice: number;
};

export type ReturnableBill = {
  invoiceId: string;
  invoiceNumber: string;
  invoiceDate: string;
  shopId: string;
  customerId: string;
  /** Why nothing can be returned on this bill, or null. */
  refusal: string | null;
  pricesIncludeTax: boolean;
  lines: ReturnableLine[];
};

const num = (value: unknown): number => {
  const n = Number(value ?? 0);
  return Number.isFinite(n) ? n : 0;
};
const text = (value: unknown): string => (typeof value === 'string' ? value : '');

export function toReturnableBill(raw: unknown): ReturnableBill {
  const r = (raw ?? {}) as Record<string, unknown>;
  return {
    invoiceId: text(r.invoiceId),
    invoiceNumber: text(r.invoiceNumber),
    invoiceDate: text(r.invoiceDate),
    shopId: text(r.shopId),
    customerId: text(r.customerId),
    refusal: text(r.refusal) || null,
    pricesIncludeTax: r.pricesIncludeTax === true,
    lines: Array.isArray(r.lines)
      ? (r.lines as Record<string, unknown>[]).map((line) => ({
          billLineNo: num(line.billLineNo),
          productId: text(line.productId),
          productCode: text(line.productCode),
          description: text(line.description),
          uom: text(line.uom),
          isService: line.isService === true,
          sold: num(line.sold),
          returned: num(line.returned),
          remaining: num(line.remaining),
          netUnitPrice: num(line.netUnitPrice),
        }))
      : [],
  };
}

/** What was typed on one bill line. */
export type ReturnEntry = { quantity: string; price: string; condition: ReturnCondition; serials: string[] };
export type ReturnEntries = Record<string, ReturnEntry>;

export const emptyEntry = (): ReturnEntry => ({ quantity: '', price: '', condition: 'SELLABLE', serials: [] });

export type ReturnItem = {
  productId: string;
  billLineNo: number;
  quantity: number;
  unitPrice?: number;
  condition?: ReturnCondition;
  serialNumbers?: string[];
};

export type ReturnItems = { items: ReturnItem[]; problem: null } | { items: null; problem: string };

export const NOTHING_CHOSEN = 'Say how many of each item come back.';

/**
 * The lines to send, or the first thing to put right. A price is sent only when the person lowered it: left alone, the
 * server credits what the line was billed at.
 */
export function returnItems(lines: readonly ReturnableLine[], entries: ReturnEntries, serialised: ReadonlySet<string>): ReturnItems {
  const items: ReturnItem[] = [];
  const wrong = (problem: string): ReturnItems => ({ items: null, problem });
  for (const line of lines) {
    const entry = entries[String(line.billLineNo)];
    // A line with nothing left has no box on the screen: what was typed on it earlier is left out.
    if (!entry || !entry.quantity.trim() || line.remaining <= 0) continue;
    const quantity = parseQuantity(entry.quantity);
    if (!Number.isFinite(quantity) || quantity < 0) return wrong(`${line.description}: enter the quantity as a number.`);
    if (quantity === 0) continue;
    if (Math.abs(Math.round(quantity * 1000) - quantity * 1000) > 1e-6) return wrong(`${line.description}: use at most 3 decimals in the quantity.`);
    if (quantity > line.remaining + 1e-9) return wrong(`${line.description}: only ${line.remaining} can still come back.`);

    const item: ReturnItem = { productId: line.productId, billLineNo: line.billLineNo, quantity };
    if (entry.price.trim()) {
      const price = parseAmount(entry.price);
      if (price === null) return wrong(`${line.description}: enter the price like 120 or 120.50.`);
      if (price > line.netUnitPrice + 0.0001) return wrong(`${line.description}: the price can be at most ${line.netUnitPrice.toFixed(2)}, what it was billed at.`);
      if (price < line.netUnitPrice - 0.0001) item.unitPrice = price;
    }
    if (!line.isService) {
      item.condition = entry.condition;
      if (serialised.has(line.productId)) {
        const problem = serialProblem(line.description, quantity, entry.serials);
        if (problem) return wrong(problem);
        item.serialNumbers = entry.serials;
      }
    }
    items.push(item);
  }
  return items.length ? { items, problem: null } : wrong(NOTHING_CHOSEN);
}

/** The server's credit for a return, before it is saved. A refused one carries the reason and no money. */
export type ReturnPreview = {
  refusal: string | null;
  noGstReversed: boolean;
  lines: {
    productId: string;
    billLineNo: number | null;
    quantity: number | string;
    uom: string;
    unitPrice: number | string;
    taxableValue: number | string;
    lineValue: number | string;
  }[];
  taxableValue: number | string | null;
  cgstAmount: number | string | null;
  sgstAmount: number | string | null;
  igstAmount: number | string | null;
  cessAmount: number | string | null;
  totalValue: number | string | null;
  /** How much of the credit pays off what is still owed on the bill. */
  settlesBill: number | string | null;
  canBeHandedBack: number | string | null;
};

export const CREDIT_WORDS = {
  beforeTax: 'Before GST',
  cgst: 'CGST',
  sgst: 'SGST',
  igst: 'IGST',
  cess: 'Cess',
  total: 'Credit',
  settles: 'Taken off what is owed on the bill',
  handBack: 'Can be handed back',
} as const;

/** The credit as rows to show: the server's own figures, with the empty ones left out. */
export function creditRows(preview: ReturnPreview): { label: string; value: number; strong?: boolean }[] {
  if (preview.refusal || preview.totalValue === null) return [];
  const rows: { label: string; value: number; strong?: boolean }[] = [];
  const add = (label: string, value: number | string | null, strong?: boolean) => {
    const n = num(value);
    if (n > 0 || strong) rows.push({ label, value: n, ...(strong ? { strong } : {}) });
  };
  add(CREDIT_WORDS.beforeTax, preview.taxableValue);
  add(CREDIT_WORDS.cgst, preview.cgstAmount);
  add(CREDIT_WORDS.sgst, preview.sgstAmount);
  add(CREDIT_WORDS.igst, preview.igstAmount);
  add(CREDIT_WORDS.cess, preview.cessAmount);
  add(CREDIT_WORDS.total, preview.totalValue, true);
  add(CREDIT_WORDS.settles, preview.settlesBill);
  add(CREDIT_WORDS.handBack, preview.canBeHandedBack);
  return rows;
}

/** A return that names no bill needs its own permission, which the server reads as written. */
export const NO_BILL_PERMISSION = 'returns:no_bill';
export const mayReturnWithoutBill = (user: { permissions?: readonly string[] } | null | undefined): boolean =>
  user?.permissions?.includes(NO_BILL_PERMISSION) ?? false;

/** Bills a return can start from: a draft or a voided one has nothing to give back. */
export const returnableStatus = (status: string): boolean => status !== 'DRAFT' && status !== 'VOID';

export type HandBackBody = { amount: number; method: string; posShiftId?: string };

/** Only cash comes out of a till's drawer, so only cash is counted with a shift. */
export const isCashMethod = (method: string, modes: readonly { name: string; type: string }[]): boolean =>
  method.trim().toUpperCase() === 'CASH' || modes.some((mode) => mode.name === method && mode.type === 'CASH');

/** Money is handed back from the credit note of a posted return, up to what the server says is left. */
export const canOfferHandBack = (status: string, canHandBack: number): boolean => status === 'POSTED' && canHandBack > 0;

export function handBackProblem(amount: string, most: number): string | null {
  const value = parseAmount(amount);
  if (value === null) return 'Enter the amount, like 500 or 500.50.';
  if (value <= 0) return 'The amount must be more than zero.';
  if (value > most + 0.004) return `At most ${most.toFixed(2)} can be handed back.`;
  return null;
}
