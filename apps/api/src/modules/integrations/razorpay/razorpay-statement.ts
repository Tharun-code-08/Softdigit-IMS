import { Prisma } from '@prisma/client';
import type { RazorpayPayment } from '@/common/integrations/razorpay/razorpay-payments';
import type { RazorpayRefund, RazorpaySettlement } from '@/common/integrations/razorpay/razorpay-settlements';
import type { KeyedStatementRow } from '../../accounting/banking/bank-accounts.service';

/** An entry's day in India, where a Razorpay (INR) account's money moves: its statement date. */
export const indianDay = (unixSeconds: number) => new Date(`${new Date((unixSeconds + 5.5 * 3600) * 1000).toISOString().slice(0, 10)}T00:00:00.000Z`);
const rupees = (paise: number) => new Prisma.Decimal(paise).div(100);
const ZERO = new Prisma.Decimal(0);

/**
 * A Razorpay account's statement, as lines of its clearing bank account (#195): money comes in with each captured
 * payment and goes out with each refund and each settlement to the bank, with the settlement's fee and the GST on it
 * as lines of their own, so a bank rule can book them. Payments, refunds and settlements net to the settlement: the
 * clearing account comes back to what is still to be settled.
 *
 * - A payment's reference is its id, as on the receipt the payment sync records, so the two match.
 * - A settlement's reference is its UTR, as the bank's statement shows the payout, so the transfer matches too.
 * - Each line's key is the Razorpay id it comes from, so a line comes in once however often it is read.
 * - Only what happened: payments captured (or captured and since refunded), settlements processed, and refunds once
 *   made: Razorpay takes a refund from the balance when it is made, so one still pending is a line too (a failed one
 *   is not). A refund that fails after it was imported needs a line by hand.
 *
 * Lines are oldest first, a day's payments before its refunds and settlements.
 */
export function razorpayStatementRows(entries: { payments: RazorpayPayment[]; refunds: RazorpayRefund[]; settlements: RazorpaySettlement[] }): KeyedStatementRow[] {
  const lines: { at: number; order: number; line: KeyedStatementRow }[] = [];
  const add = (at: number, order: number, key: string, description: string, reference: string | null, deposit: Prisma.Decimal, withdrawal: Prisma.Decimal) =>
    lines.push({ at, order, line: { key, row: { date: indianDay(at), valueDate: null, description, reference, deposit, withdrawal, balance: null } } });

  for (const p of entries.payments) {
    if ((p.status !== 'captured' && p.status !== 'refunded') || p.currency !== 'INR' || p.amount <= 0) continue;
    add(p.createdAt, 0, `razorpay:payment:${p.id}`, `Razorpay payment ${p.id}${p.method ? ` (${p.method})` : ''}`, p.id, rupees(p.amount), ZERO);
  }
  for (const r of entries.refunds) {
    if ((r.status !== 'processed' && r.status !== 'pending') || r.amount <= 0) continue;
    add(r.createdAt, 1, `razorpay:refund:${r.id}`, `Razorpay refund ${r.id}${r.paymentId ? ` of payment ${r.paymentId}` : ''}`, r.id, ZERO, rupees(r.amount));
  }
  for (const s of entries.settlements) {
    if (s.status !== 'processed') continue;
    if (s.amount > 0) add(s.createdAt, 2, `razorpay:settlement:${s.id}`, `Razorpay settlement ${s.id} to the bank${s.utr ? `, UTR ${s.utr}` : ''}`, s.utr ?? s.id, ZERO, rupees(s.amount));
    // Razorpay's fees include the GST on them: the fee and the GST go as lines of their own.
    const fee = s.fees - s.tax;
    if (fee > 0) add(s.createdAt, 3, `razorpay:settlement:${s.id}:fee`, `Razorpay fee, settlement ${s.id}`, s.id, ZERO, rupees(fee));
    if (s.tax > 0) add(s.createdAt, 4, `razorpay:settlement:${s.id}:tax`, `GST on Razorpay fee, settlement ${s.id}`, s.id, ZERO, rupees(s.tax));
  }
  return lines.sort((a, b) => indianDay(a.at).getTime() - indianDay(b.at).getTime() || a.order - b.order || a.at - b.at).map((l) => l.line);
}
