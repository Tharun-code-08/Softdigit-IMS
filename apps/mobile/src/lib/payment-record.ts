import type { PaidAnswer, ReceiptAnswer } from '@/contracts/payment';
import type { PaymentSide } from '@/lib/payment-form';
import { WALK_IN_CUSTOMER_CODE } from '@/lib/pos/walk-in';

/**
 * Money that came from a customer or went to a supplier, as its list and its page show it. The server names the two differently,
 * and the page of a supplier payment comes with the whole record of the supplier: only what is named here is taken over. Tested in
 * payment-record.test.ts.
 */
export type PaymentRecord = {
  id: string;
  number: string;
  date: string;
  amount: number;
  currency: string | null;
  method: string | null;
  reference: string | null;
  shopId: string;
  /** The customer or the supplier. A walk-in buyer and a one-time supplier go by their own name. Null in the list of an older server. */
  party: { id: string; name: string; email: string | null } | null;
  /** The bill it is for. */
  bill: { id: string; number: string; status: string | null } | null;
  /** It was made by a payment entry, which is undone as a whole. */
  paymentEntryId: string | null;
  reversedAt: string | null;
  /** What follows stands only on the page of one. */
  reversedById: string | null;
  reversalReason: string | null;
  shopName: string | null;
  remarks: string | null;
  /** From a bill of the till. */
  isCounterSale: boolean;
  isWalkIn: boolean;
  walkInPhone: string | null;
  updatedAt?: string;
};

const textIn = (value: unknown): string | null => (typeof value === 'string' && value !== '' ? value : null);
const amountIn = (value: unknown): number => {
  const amount = Number(value ?? 0);
  return Number.isFinite(amount) ? amount : 0;
};

type Payer = { id?: string; email?: string | null; customerCode?: string; customerName?: string };
type Payee = { id?: string; email?: string | null; supplierName?: string };

/** What both sides name alike. */
function shared(raw: ReceiptAnswer | PaidAnswer) {
  return {
    id: String(raw.id ?? ''),
    amount: amountIn(raw.amount),
    method: textIn(raw.method),
    reference: textIn(raw.reference),
    shopId: String(raw.shopId ?? ''),
    paymentEntryId: textIn(raw.paymentEntryId),
    reversedAt: textIn(raw.reversedAt),
    reversedById: textIn(raw.reversedById),
    reversalReason: textIn(raw.reversalReason),
    shopName: textIn(raw.shop?.shopName),
    remarks: textIn(raw.remarks),
    updatedAt: textIn(raw.updatedAt) ?? undefined,
  };
}

const partyOf = (id: unknown, name: string | null, email: unknown): PaymentRecord['party'] => (textIn(id) ? { id: String(id), name: name ?? '', email: textIn(email) } : null);
const billOf = (bill: { id?: string; status?: string }, number: unknown): PaymentRecord['bill'] => (textIn(bill.id) ? { id: String(bill.id), number: textIn(number) ?? '', status: textIn(bill.status) } : null);

/** A receipt: money that a customer has paid. */
export function toReceipt(value: unknown): PaymentRecord {
  const raw = (value ?? {}) as ReceiptAnswer;
  const invoice: Partial<NonNullable<ReceiptAnswer['invoice']>> = raw.invoice ?? {};
  // In the list the customer stands beside the bill, on the page of one within it.
  const customer: Payer = raw.customer ?? invoice.customer ?? {};
  return {
    ...shared(raw),
    number: textIn(raw.receiptNumber) ?? 'Payment',
    date: String(raw.receiptDate ?? ''),
    currency: textIn(raw.currency) ?? textIn(invoice.currency),
    party: partyOf(customer.id, textIn(raw.walkInName) ?? textIn(invoice.walkInName) ?? textIn(customer.customerName), customer.email),
    bill: billOf(invoice, invoice.invoiceNumber),
    isCounterSale: invoice.fromTill === true || textIn(invoice.posShiftId) !== null,
    isWalkIn: customer.customerCode === WALK_IN_CUSTOMER_CODE,
    walkInPhone: textIn(invoice.walkInPhone),
  };
}

/** Money that a supplier was paid. */
export function toSupplierPayment(value: unknown): PaymentRecord {
  const raw = (value ?? {}) as PaidAnswer;
  const bill: Partial<NonNullable<PaidAnswer['supplierBill']>> = raw.supplierBill ?? {};
  const supplier: Payee = raw.supplier ?? bill.supplier ?? {};
  return {
    ...shared(raw),
    number: textIn(raw.paymentNumber) ?? 'Payment',
    date: String(raw.paymentDate ?? ''),
    // Older ones do not name their currency. It is that of the bill.
    currency: textIn(raw.currency) ?? textIn(bill.currency),
    party: partyOf(supplier.id, textIn(raw.oneTimeSupplierName) ?? textIn(supplier.supplierName), supplier.email),
    bill: billOf(bill, bill.billNumber),
    isCounterSale: false,
    isWalkIn: false,
    walkInPhone: null,
  };
}

export const TO_PAYMENT: Record<PaymentSide, (value: unknown) => PaymentRecord> = { customer: toReceipt, supplier: toSupplierPayment };

export type PaymentFilters = { shopId?: string; partyId?: string; search?: string; from?: string; to?: string };

/**
 * What a list asks the server for. `isNewer`: it knows the filters (`document-search`); an older one refuses them. Reversed supplier
 * payments are left out unless one asks for them, and receipts always have them.
 */
export function paymentQuery(side: PaymentSide, { shopId, partyId, search, from, to }: PaymentFilters, isNewer: boolean): Record<string, string | undefined> {
  const filters = isNewer ? { search, shop_id: shopId, [side === 'customer' ? 'customer_id' : 'supplier_id']: partyId, date_from: from, date_to: to } : {};
  return { ...filters, ...(side === 'supplier' ? { include_reversed: 'true' } : {}) };
}
