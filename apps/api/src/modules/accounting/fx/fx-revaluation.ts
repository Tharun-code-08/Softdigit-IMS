import { GlPartyType, PaymentAllocationDocType, Prisma } from '@prisma/client';
import type { VoucherLine } from '../posting/document-voucher.service';
import { toBase } from './exchange-rates';

const ZERO = new Prisma.Decimal(0);

/** A foreign-currency invoice or bill open on the revaluation date (accounting roadmap 6.2). */
export type OpenForeignDocument = {
  documentType: PaymentAllocationDocType;
  documentId: string;
  documentNumber: string;
  partyType: GlPartyType;
  partyId: string;
  shopId: string;
  currency: string;
  /** In its currency: the total, and what receipts or payments dated on or before the revaluation date settled. */
  total: Prisma.Decimal;
  settled: Prisma.Decimal;
  documentRate: Prisma.Decimal;
};

export type RevaluationLine = OpenForeignDocument & {
  openAmount: Prisma.Decimal;
  closingRate: Prisma.Decimal;
  /** In the base currency: what the books carry the open amount at, and what it is worth at the closing rate. */
  carryingValue: Prisma.Decimal;
  revaluedValue: Prisma.Decimal;
  difference: Prisma.Decimal;
};

/**
 * One document restated: its open amount (the total less what was settled by the date) at the closing rate, against
 * what the books carry it at (the total at the document's rate less what its settlements took off at that rate, the
 * same telescoping its receipts or payments post). A positive difference raises the balance: a gain on a receivable,
 * a loss on a payable.
 */
export function revalue(doc: OpenForeignDocument, closingRate: Prisma.Decimal.Value): RevaluationLine {
  const openAmount = doc.total.sub(doc.settled);
  const carryingValue = toBase(doc.total, doc.documentRate).sub(toBase(doc.settled, doc.documentRate));
  const revaluedValue = toBase(openAmount, closingRate);
  return { ...doc, openAmount, closingRate: new Prisma.Decimal(closingRate), carryingValue, revaluedValue, difference: revaluedValue.sub(carryingValue) };
}

/** What the revaluation gains and loses: a receivable gains when restated higher, a payable when restated lower. */
export function revaluationTotals(lines: Pick<RevaluationLine, 'partyType' | 'difference'>[]) {
  let gain = ZERO;
  let loss = ZERO;
  for (const line of lines) {
    const effect = line.partyType === GlPartyType.CUSTOMER ? line.difference : line.difference.neg();
    if (effect.gt(0)) gain = gain.add(effect);
    else loss = loss.sub(effect);
  }
  return { gain, loss, net: gain.sub(loss) };
}

/**
 * The revaluation's voucher: each document's party account raised or lowered by its difference (Debtors for a
 * customer, Creditors for a supplier, on its shop), and Unrealized Exchange Gain/Loss taking the other side per shop.
 * A document with no difference posts nothing.
 */
export function revaluationVoucherLines(lines: RevaluationLine[]): VoucherLine[] {
  const out: VoucherLine[] = [];
  const perShop = new Map<string, Prisma.Decimal>();
  for (const line of lines) {
    if (line.difference.isZero()) continue;
    const customer = line.partyType === GlPartyType.CUSTOMER;
    // Debits are positive: a receivable worth more is a debit to Debtors; a payable worth more, a credit to Creditors.
    const amount = customer ? line.difference : line.difference.neg();
    out.push({
      key: customer ? 'debtors' : 'creditors',
      shopId: line.shopId,
      amount,
      partyType: line.partyType,
      partyId: line.partyId,
      remarks: `${line.documentNumber}: ${line.openAmount.toFixed(2)} ${line.currency} at ${line.closingRate.toString()}`,
    });
    perShop.set(line.shopId, (perShop.get(line.shopId) ?? ZERO).add(amount));
  }
  for (const [shopId, sum] of perShop) {
    if (!sum.isZero()) out.push({ key: 'unrealized_exchange_gain_loss', shopId, amount: sum.neg(), remarks: sum.gt(0) ? 'Unrealized exchange gain' : 'Unrealized exchange loss' });
  }
  return out;
}
