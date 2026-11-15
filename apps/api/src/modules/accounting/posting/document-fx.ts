import { BadRequestException } from '@nestjs/common';
import { GlPartyType, Prisma } from '@prisma/client';
import { baseCurrencyForShop } from '../../../common/utils/base-currency';
import { toBase } from '../fx/exchange-rates';
import type { VoucherLine } from './document-voucher.service';

const ONE = new Prisma.Decimal(1);
const ZERO = new Prisma.Decimal(0);

/**
 * The rate a document's amounts turn into the base currency at (accounting roadmap 6.1b, 6.1c): its own rate, or 1
 * for the base currency (and for documents from before rates were kept, which were posted as they stood).
 */
export const documentRate = (doc: { fxRateUsed?: Prisma.Decimal.Value | null }) => (doc.fxRateUsed ? new Prisma.Decimal(doc.fxRateUsed) : ONE);

/**
 * Whether the books treat a document as foreign-currency (6.1b, 6.1c): in another currency than the base AND with a
 * rate kept. A document without a rate stays in the base currency, as the books always posted it. That covers every
 * invoice, receipt, bill and supplier payment from before rates were kept, and so the older sales documents that say
 * USD only because the column defaulted to it until slice 0.4 (#401), although their amounts are in the tenant's own
 * currency. (A bill's currency may be null: the base.)
 */
export const isForeignDocument = (doc: { currency?: string | null; fxRateUsed?: Prisma.Decimal.Value | null }, base: string) =>
  !!doc.currency && doc.currency !== base && doc.fxRateUsed != null;

/** The Prisma filter for invoices the books keep in the base currency (see `isForeignDocument`). */
export const baseCurrencyInvoiceWhere = (base: string): Prisma.InvoiceHeaderWhereInput => ({ OR: [{ currency: base }, { fxRateUsed: null }] });

/** The Prisma filter for supplier bills the books keep in the base currency (see `isForeignDocument`). */
export const baseCurrencyBillWhere = (base: string): Prisma.SupplierBillHeaderWhereInput => ({ OR: [{ currency: null }, { currency: base }, { fxRateUsed: null }] });

/**
 * Voucher lines in the base currency: each amount converted at the rate (rounded half up to the paisa), and the
 * rounding difference that leaves put on the line that absorbs it (Sales by default), so the voucher still balances.
 * At a rate of 1 the lines are returned as they are.
 */
export function linesInBase(lines: VoucherLine[], rate: Prisma.Decimal.Value, absorbs: (line: VoucherLine) => boolean = (line) => line.key === 'sales'): VoucherLine[] {
  const r = new Prisma.Decimal(rate);
  if (r.eq(ONE)) return lines;
  const converted = lines.map((line) => ({ ...line, amount: toBase(line.amount, r) }));
  const rest = converted.reduce((sum, line) => sum.add(line.amount), ZERO);
  if (rest.isZero()) return converted;
  const index = converted.findIndex(absorbs);
  const target = index >= 0 ? index : converted.length - 1;
  converted[target] = { ...converted[target], amount: converted[target].amount.sub(rest) };
  return converted;
}

/**
 * A receipt on a foreign-currency invoice, in the base currency: the bank takes the amount at the receipt's rate;
 * Debtors gives up what this receipt settles at the invoice's rate, worked out from what was settled before and after
 * it (so that once the invoice is settled in full its Debtors balance is exactly nothing); the difference is the
 * exchange gain (a credit) or loss (a debit).
 */
export function foreignReceiptLines(
  receipt: { shopId: string; amount: Prisma.Decimal.Value },
  customerId: string,
  receivedInto: Pick<VoucherLine, 'key' | 'accountId'>,
  rates: { invoice: Prisma.Decimal.Value; receipt: Prisma.Decimal.Value },
  settledBefore: Prisma.Decimal.Value,
): VoucherLine[] {
  const amount = new Prisma.Decimal(receipt.amount);
  const before = new Prisma.Decimal(settledBefore);
  const bank = toBase(amount, rates.receipt);
  const debtors = toBase(before.add(amount), rates.invoice).sub(toBase(before, rates.invoice));
  const difference = bank.sub(debtors);
  return [
    { ...receivedInto, shopId: receipt.shopId, amount: bank },
    { key: 'debtors', shopId: receipt.shopId, amount: debtors.neg(), partyType: GlPartyType.CUSTOMER, partyId: customerId },
    ...(difference.isZero() ? [] : [{ key: 'exchange_gain_loss' as const, shopId: receipt.shopId, amount: difference.neg(), remarks: difference.gt(0) ? 'Exchange gain' : 'Exchange loss' }]),
  ];
}

/**
 * A supplier payment on a foreign-currency bill, in the base currency (6.1c): the bank gives the amount at the
 * payment's rate; Creditors takes off what this payment settles at the bill's rate, worked out from what was settled
 * before and after it (so once the bill is settled in full its Creditors balance is exactly nothing); the difference is
 * the exchange loss (a debit: more paid in the base currency than the debt was booked at) or gain (a credit).
 */
export function foreignPaymentLines(
  payment: { shopId: string; amount: Prisma.Decimal.Value },
  supplierId: string,
  paidFrom: Pick<VoucherLine, 'key' | 'accountId'>,
  rates: { bill: Prisma.Decimal.Value; payment: Prisma.Decimal.Value },
  settledBefore: Prisma.Decimal.Value,
): VoucherLine[] {
  const amount = new Prisma.Decimal(payment.amount);
  const before = new Prisma.Decimal(settledBefore);
  const bank = toBase(amount, rates.payment);
  const creditors = toBase(before.add(amount), rates.bill).sub(toBase(before, rates.bill));
  const difference = bank.sub(creditors);
  return [
    { key: 'creditors', shopId: payment.shopId, amount: creditors, partyType: GlPartyType.SUPPLIER, partyId: supplierId },
    { ...paidFrom, shopId: payment.shopId, amount: bank.neg() },
    ...(difference.isZero() ? [] : [{ key: 'exchange_gain_loss' as const, shopId: payment.shopId, amount: difference, remarks: difference.gt(0) ? 'Exchange loss' : 'Exchange gain' }]),
  ];
}

/**
 * Supplier returns and payment entries work in the base currency; a bill in another currency is settled by supplier
 * payments on it (6.1c), so they are refused for it for now. Its `fxRateUsed` must be selected.
 */
export async function assertBaseCurrencyBill(
  tx: Prisma.TransactionClient,
  bill: { billNumber: string; shopId: string; currency: string | null; fxRateUsed: Prisma.Decimal.Value | null },
  what: string,
) {
  if (!bill.currency || bill.fxRateUsed == null) return;
  const base = await baseCurrencyForShop(tx, bill.shopId);
  if (isForeignDocument(bill, base)) throw new BadRequestException(`${what} cannot be applied to bill ${bill.billNumber}: it is in ${bill.currency}, and only supplier payments on it settle a foreign-currency bill for now`);
}

/**
 * Credit notes, returns and payment entries work in the base currency; an invoice in another currency is settled by
 * receipts on it (accounting roadmap 6.1b), so they are refused for it until they learn its rate. Its `fxRateUsed`
 * must be selected: without a rate an invoice is in the base currency (see `isForeignDocument`).
 */
export async function assertBaseCurrencyInvoice(
  tx: Prisma.TransactionClient,
  invoice: { invoiceNumber: string; shopId: string; currency?: string | null; fxRateUsed: Prisma.Decimal.Value | null },
  what: string,
) {
  if (!invoice.currency || invoice.fxRateUsed == null) return;
  const base = await baseCurrencyForShop(tx, invoice.shopId);
  if (isForeignDocument(invoice, base)) throw new BadRequestException(`${what} cannot be applied to invoice ${invoice.invoiceNumber}: it is in ${invoice.currency}, and only receipts on it settle a foreign-currency invoice for now`);
}
