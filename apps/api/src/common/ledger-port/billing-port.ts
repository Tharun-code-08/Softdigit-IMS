import type { CustomerRefund, GstSupplyType, InvoiceHeader, InvoiceStatus, PaymentReceipt, Prisma } from '@prisma/client';
import type { Takings } from '../finance/takings';

/**
 * What Inventory asks the billing side of Accounting for: the documents a counter sale and a return create, and the
 * few things the till reads back from the books. The ledger port (`ledger-port.ts`) is the other half: facts about
 * stock that return nothing. This one returns what the caller needs (the saved invoice and receipts) because a counter
 * sale hands them straight to the till.
 *
 * Inventory code states what happened ("this sale was paid like so", "this return came back") and never builds an
 * invoice, a receipt or a credit note itself, and never says which accounts they touch: `modules/accounting/posting/
 * billing.adapter.ts` does, and provides `BILLING_PORT`. Inventory modules import this file and nothing from
 * Accounting or Compliance (`common/architecture/import-direction.spec.ts` checks it).
 *
 * The writing methods run inside the caller's database transaction and never catch: a posting the books refuse (a
 * closed period, a frozen account), a foreign-currency or deferred invoice a return cannot touch, or a concurrent
 * change throws, the caller's transaction rolls back, and the sale or return is not saved. Document numbers are drawn
 * by the caller (so the numbering order does not move) and passed in.
 */
export const BILLING_PORT = Symbol('BILLING_PORT');

type Money = Prisma.Decimal;

/** One payment taken at the counter, as the till normalised it (method upper-cased, amount rounded). */
export interface PosSalePayment {
  receiptNumber: string;
  amount: Money;
  method: string;
  reference: string | null;
}

/** A counter sale was completed: its stock left and its order is saved; the bill and the payments follow. */
export interface PosSaleFact {
  /** The company the shop belongs to (the `invoice.created` event is addressed to it). */
  companyId: string;
  shopId: string;
  userId: string;
  salesOrderId: string;
  invoiceNumber: string;
  /** The sale's day in the shop's own calendar. */
  saleDate: Date;
  customer: { id: string; salesPersonId: string | null; taxId: string | null };
  /** The till shift the sale belongs to, if one is open. */
  shiftId: string | null;
  currency: string;
  pricesIncludeTax: boolean;
  placeOfSupply: string | null;
  supplyType: GstSupplyType;
  remarks: string;
  /** The walk-in buyer's name and mobile number, printed on the bill. */
  walkInName: string | null;
  walkInPhone: string | null;
  /** The cash the buyer handed over, kept for the change, when it covers the bill. */
  amountReceived: Money | null;
  discountAmount: Money;
  taxAmount: Money;
  totalCgst: Money;
  totalSgst: Money;
  totalIgst: Money;
  totalCess: Money;
  /** The bill's total: what the payments add up to. */
  totalValue: Money;
  /** A sale with a service line keeps its own invoice lines (the service's text and SAC); else null. */
  serviceLines: Array<Omit<Prisma.InvoiceItemCreateManyInput, 'invoiceId'>> | null;
  payments: PosSalePayment[];
}

/** What the books saved for the sale. Both are the rows as created, so the till's response carries every field. */
export interface PosSaleIssued {
  invoice: InvoiceHeader;
  payments: PaymentReceipt[];
}

/** A posted customer return: its value and the tax its lines reverse. */
export interface ReturnCreditNoteFact {
  shopId: string;
  userId: string;
  customerId: string;
  returnId: string;
  returnNumber: string;
  returnDate: Date;
  /** The invoice the goods were sold on, when the return names one. */
  invoiceId: string | null;
  /** The sales order they were sold on: its invoice is the sale, when the return names no invoice. */
  salesOrderId: string | null;
  /** The credit note's number, drawn by the caller. */
  creditNumber: string;
  /** What the return is worth: the credit note's amount. */
  amount: Money;
  /** The return's lines, for the tax they reverse. */
  items: Array<{ taxableValue: Money; cgstAmount: Money; sgstAmount: Money; igstAmount: Money; cessAmount: Money }>;
}

/** One line of a bill, as a return against it reads it. */
export interface ReturnBillLine {
  /** The line's place on the bill, from 1. */
  lineNo: number;
  /** For a till service line, the shop's service placeholder; null for a line of free text, which cannot be returned. */
  productId: string | null;
  /** A till service line: its money can be credited, but nothing goes back into stock. */
  isService: boolean;
  description: string;
  uom: string;
  quantity: Money;
  /** Per unit after the line discount, on the bill's own basis (with GST when its prices include it). Not rounded. */
  netUnitPrice: Money;
  cgstRate: Money;
  sgstRate: Money;
  igstRate: Money;
  cessRate: Money;
  cessPerUnit: Money;
  /** The cess the whole line charged. */
  cessAmount: Money;
}

/** A bill as a customer return is checked against it. */
export interface ReturnBill {
  id: string;
  invoiceNumber: string;
  invoiceDate: Date;
  shopId: string;
  customerId: string;
  salesOrderId: string | null;
  deliveryNoteId: string | null;
  status: InvoiceStatus;
  pricesIncludeTax: boolean;
  supplyType: GstSupplyType;
  totalValue: Money;
  paidValue: Money;
  openBalance: Money;
  /** Why no return can be taken against it, in words for the person; null when one can. */
  refusal: string | null;
  /** The bill's own lines; a bill that keeps none has its sales order's. */
  lines: ReturnBillLine[];
  /**
   * What credit notes made without a return already credited on this bill, on the bill's own price basis. They bring
   * no goods back: they lower what a return of the bill can still credit.
   */
  credited: Array<{ productId: string | null; description: string; value: Money; cessAmount: Money }>;
}

/** Money handed back to the customer out of a return's credit note. */
export interface CustomerRefundFact {
  companyId: string;
  shopId: string;
  userId: string;
  customerId: string;
  returnId: string;
  returnNumber: string;
  creditNoteId: string;
  /** The bill whose money is being handed back. */
  invoiceId: string;
  amount: Money;
  method: string;
  /** The shop's calendar day. */
  refundDate: Date;
  posShiftId: string | null;
}

/** A credit note settles (part of) an open invoice of the same customer and shop. */
export interface CreditApplication {
  creditNoteId: string;
  invoiceId: string;
  userId: string;
  /** At most this much (default: all of the credit note's unapplied credit). */
  amount?: Money;
}

/** A supplier return's value is set against the supplier's open bill. */
export interface SupplierReturnDebit {
  shopId: string;
  supplierId: string | null;
  goodsReceiptId: string | null;
  purchaseOrderId: string | null;
  /** What the supplier owes back, with GST. */
  totalValue: Prisma.Decimal.Value;
  userId: string | null;
}

/** A line going back to the supplier. */
export interface SupplierReturnLineInput {
  goodsReceiptItemId: string | null;
  productId: string;
  quantity: Money;
  /** The receipt's price for it. */
  unitCost: Money;
  product?: { hsnCode: string | null; gstRate: Money } | null;
}

/** What the line is worth to the supplier: their price, and the GST charged on it. lineValue is before GST. */
export interface SupplierReturnLineAmounts {
  unitCost: Money;
  lineValue: Money;
  gstRate: Money;
  cgstAmount: Money;
  sgstAmount: Money;
  igstAmount: Money;
  cessRate: Money;
  cessPerUnit: Money;
  cessAmount: Money;
  itcEligible: boolean;
}

/** totalValue is what the supplier owes back: before GST under reverse charge, else with it. */
export interface SupplierReturnTotals {
  taxableValue: Money;
  totalCgst: Money;
  totalSgst: Money;
  totalIgst: Money;
  totalCess: Money;
  totalValue: Money;
  reverseCharge: boolean;
}

/** The receipt's bill, as a return reads it. */
export interface SupplierReturnBill {
  reverseCharge: boolean;
  /** The bill was entered at MRP: its unit costs include GST (and cess). */
  pricesIncludeTax?: boolean;
  totalIgst: Money;
  items: Array<{
    grItemId: string | null;
    productId: string | null;
    unitCost: Money;
    gstRate: Money;
    cessRate: Money;
    cessPerUnit: Money;
    itcEligible: boolean;
  }>;
}

export interface SupplierReturnPricingInput {
  companyId: string | null;
  shop: { taxId?: string | null; gstRegistration?: { stateCode: string } | null } | null;
  supplier: { taxId?: string | null; state?: string | null } | null;
  bill: SupplierReturnBill | null;
  items: SupplierReturnLineInput[];
}

/** The GSTR-1 figures a shop's end-of-day report shows, as the GST register builds them (passed on as they are). */
export interface DayGstr1 {
  gstin: string | null;
  summary: unknown;
  b2cs: unknown;
  warnings: string[];
}

export interface BillingPort {
  /**
   * The bill and the payments of a counter sale: the paid invoice (with its own lines for a service), the
   * `invoice.created` event, one receipt per payment, the invoice's and each receipt's ledger vouchers (while the
   * company's books are active) and the e-invoice request (a sale to a registered business under a GSTIN with
   * e-invoicing on). In that order.
   */
  issuePosSale(tx: Prisma.TransactionClient, fact: PosSaleFact): Promise<PosSaleIssued>;

  /**
   * The credit note for a posted customer return: refuses a return on a foreign-currency or deferred invoice, saves
   * the credit note on the sale's tax template and dimensions, posts its voucher, asks for its e-invoice and, when
   * the return names an invoice, settles that invoice with the credit first.
   */
  issueCreditNoteForReturn(tx: Prisma.TransactionClient, fact: ReturnCreditNoteFact): Promise<void>;

  /** Apply credit from a credit note to an open invoice of the same customer and shop. Returns the amount applied. */
  applyCreditNoteToInvoice(tx: Prisma.TransactionClient, application: CreditApplication): Promise<Money>;

  /**
   * A bill and its lines, as a return reads them. With `lock` (inside a transaction) the bill and its sales order are
   * held until it ends, so two returns of one bill are checked one after the other.
   */
  billForReturn(db: Prisma.TransactionClient, invoiceId: string, opts?: { lock?: boolean }): Promise<ReturnBill | null>;

  /**
   * Money handed back for a return: writes it down, takes it out of the credit note's unused credit (so the credit is
   * not used twice) and, while the books are active, posts Dr Debtors / Cr Cash or Bank. Refuses more than the note
   * has left.
   */
  recordCustomerRefund(tx: Prisma.TransactionClient, fact: CustomerRefundFact): Promise<CustomerRefund>;

  /**
   * Set a supplier return's value against the supplier's open bill (at most its open balance). Returns what was set
   * off and the bill, or nothing set off when no bill is open; recording that on the return is the caller's.
   */
  applyDebitToSupplierBill(tx: Prisma.TransactionClient, debit: SupplierReturnDebit): Promise<{ applied: Money; supplierBillId: string | null }>;

  /** What a return to the supplier is worth, priced as the receipt's bill priced it, with the GST on it. */
  supplierReturnAmounts(
    db: Pick<Prisma.TransactionClient, 'hsnCode'>,
    input: SupplierReturnPricingInput,
  ): Promise<{ rows: SupplierReturnLineAmounts[]; totals: SupplierReturnTotals }>;

  /** The payment methods that count as cash: CASH, and the company's cash-type modes of payment. */
  cashPaymentMethods(db: Pick<Prisma.TransactionClient, 'modeOfPayment'>, companyId: string): Promise<Set<string>>;

  /** Money taken at a shop on the days from `from` up to (not including) `to`, by method, with the cash among it. */
  shopTakings(db: Pick<Prisma.TransactionClient, 'modeOfPayment' | 'paymentReceipt' | 'paymentEntry'>, companyId: string, shopId: string, from: Date, to: Date): Promise<Takings>;

  /** GSTR-1 for one shop and day, for the end-of-day report. `date` is YYYY-MM-DD. */
  gstr1ForDay(companyId: string, query: { shopId: string; date: string }): Promise<DayGstr1>;
}
