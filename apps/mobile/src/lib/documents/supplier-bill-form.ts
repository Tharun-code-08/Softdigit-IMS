import type { FieldErrors } from '@/lib/errors';
import { billItems, billLineProblems, receiptBillLines, receiptPriceProblems, type BillItem, type BillLineDraft, type ReceiptBillLine, type ReceiptLineEntries } from '@/lib/documents/bill-lines';

/**
 * The two forms of a supplier bill: one for an expense, a service or an asset, and one for the goods of a posted receipt. Pure
 * rules, tested in supplier-bill-form.test.ts.
 */
type BillHead = {
  /** YYYY-MM-DD */
  billDate: string;
  supplierInvoiceNumber: string;
  supplierInvoiceDate: string;
  reverseCharge: boolean;
  /** '' for the usual ones of the supplier. */
  paymentTermsTemplateId: string;
  /** '' for what follows from the terms. */
  dueDate: string;
  remarks: string;
};
const EMPTY_HEAD: BillHead = { billDate: '', supplierInvoiceNumber: '', supplierInvoiceDate: '', reverseCharge: false, paymentTermsTemplateId: '', dueDate: '', remarks: '' };

export type PickedSupplier = { id: string; supplierName: string; supplierCode?: string | null };
export const pickedSupplier = ({ id, supplierName, supplierCode }: PickedSupplier): PickedSupplier => ({ id, supplierName, supplierCode });

export type SupplierBillForm = BillHead & { shopId: string; supplier: PickedSupplier | null; lines: BillLineDraft[] };
export const emptyBill = (shopId: string, today: string): SupplierBillForm => ({ ...EMPTY_HEAD, billDate: today, shopId, supplier: null, lines: [] });
/** The shop, the days and the terms alone are not worth keeping. */
export const isEmptyBill = ({ supplier, lines, supplierInvoiceNumber, remarks }: SupplierBillForm): boolean => supplier === null && lines.length === 0 && !supplierInvoiceNumber.trim() && !remarks.trim();

/** `supplier`: only asked for when the name on the receipt fits none. Without a date the bill takes that of the receipt. */
export type ReceiptBillForm = BillHead & ReceiptLineEntries & { supplier: PickedSupplier | null };
export const emptyReceiptBill = (): ReceiptBillForm => ({ ...EMPTY_HEAD, supplier: null, prices: {}, rates: {} });

/** What the bill says of itself, beside its lines. `paymentTermsTemplateId`, `dueDate` and `remarks` change no total. */
type HeadBody = { billDate?: string; supplierInvoiceNumber?: string; supplierInvoiceDate?: string; reverseCharge?: boolean };
type TermsBody = { paymentTermsTemplateId?: string; dueDate?: string; remarks?: string };
export type ExpenseBillBody = HeadBody & TermsBody & { shopId: string; supplierId: string; items: BillItem[] };
export type ReceiptBillBody = HeadBody & TermsBody & { supplierId?: string; lines?: ReceiptBillLine[] };

const headBody = ({ billDate, supplierInvoiceNumber, supplierInvoiceDate, reverseCharge }: BillHead): HeadBody => ({
  ...(billDate ? { billDate } : {}),
  ...(supplierInvoiceNumber.trim() ? { supplierInvoiceNumber: supplierInvoiceNumber.trim() } : {}),
  ...(supplierInvoiceDate ? { supplierInvoiceDate } : {}),
  ...(reverseCharge ? { reverseCharge: true } : {}),
});

/** What a save adds to the body of the preview. `terms`: those in use now, as a draft can name one that is not any more. */
export const termsBody = ({ paymentTermsTemplateId, dueDate, remarks }: BillHead, terms: readonly { id: string }[]): TermsBody => ({
  ...(terms.some(({ id }) => id === paymentTermsTemplateId) ? { paymentTermsTemplateId } : {}),
  ...(dueDate ? { dueDate } : {}),
  ...(remarks.trim() ? { remarks: remarks.trim() } : {}),
});

/** What is missing or wrong, by the fields of the form. `needsAccounts`: the books are active, so each line names its account. */
export function billProblems({ shopId, supplier, billDate, lines }: SupplierBillForm, needsAccounts: boolean): FieldErrors {
  return {
    ...(shopId ? {} : { shopId: 'Choose the shop' }),
    ...(supplier ? {} : { supplier: 'Choose the supplier' }),
    ...(billDate ? {} : { billDate: 'Choose a date' }),
    ...(lines.length > 0 ? billLineProblems(lines, needsAccounts) : { lines: 'Add at least one item' }),
  };
}
/** What the preview is asked with, or null while something is missing. */
export function billBody(form: SupplierBillForm, needsAccounts: boolean): ExpenseBillBody | null {
  const { shopId, supplier, billDate, lines } = form;
  const { items } = billItems(lines, needsAccounts);
  return shopId && supplier && billDate && items ? { shopId, supplierId: supplier.id, ...headBody(form), items } : null;
}

export const receiptBillProblems = (form: ReceiptBillForm): FieldErrors => receiptPriceProblems(form);
export function receiptBillBody(form: ReceiptBillForm): ReceiptBillBody | null {
  if (Object.keys(receiptBillProblems(form)).length > 0) return null;
  const lines = receiptBillLines(form);
  return { ...(form.supplier ? { supplierId: form.supplier.id } : {}), ...headBody(form), ...(lines.length > 0 ? { lines } : {}) };
}

type Money = string | number;
/** What the preview says beside the totals. */
export type BillOwed = { tds: { sectionCode: string; rate: Money; amount: Money } | null; payable: Money; reverseCharge: boolean; reverseChargeTax: Money; blockedTax: Money };
/** The rows below the total: what the supplier is paid in the end, and what of the GST is another matter. */
export const owedRows = ({ tds, payable, reverseCharge, reverseChargeTax, blockedTax }: BillOwed): { label: string; value: Money }[] => [
  ...(tds ? [{ label: `TDS deducted (${tds.sectionCode}, ${Number(tds.rate)}%)`, value: tds.amount }] : []),
  { label: 'You pay the supplier', value: payable },
  ...(reverseCharge ? [{ label: 'GST you pay the government', value: reverseChargeTax }] : []),
  ...(Number(blockedTax) > 0 ? [{ label: 'GST you cannot claim back', value: blockedTax }] : []),
];

/** Overdue from the day after its due date, while something of it is open. */
export const isOverdue = ({ status, dueDate, toPay }: { status: string; dueDate: string | null; toPay: number }, today: string): boolean =>
  status !== 'VOID' && toPay > 0 && dueDate !== null && dueDate.slice(0, 10) < today;
