import { Prisma } from '@prisma/client';
import { indianDay, razorpayStatementRows } from './razorpay-statement';

/** 2026-11-16T20:00:00Z: already the 17th in India. */
const LATE_16TH = Date.UTC(2026, 10, 16, 20, 0, 0) / 1000;
const DAY = 24 * 3600;

const payment = (id: string, amount: number, at: number, over: Partial<{ status: string; currency: string; method: string }> = {}) => ({
  id,
  amount,
  currency: 'INR',
  status: 'captured',
  method: 'upi',
  createdAt: at,
  notes: {},
  ...over,
});

describe('razorpayStatementRows', () => {
  it("dates each line by India's day, and nets a settlement's payments, refund, payout, fee and GST to nothing", () => {
    const rows = razorpayStatementRows({
      payments: [payment('pay_1', 10000, LATE_16TH), payment('pay_2', 5000, LATE_16TH + 60, { method: 'card' })],
      refunds: [{ id: 'rfnd_1', paymentId: 'pay_2', amount: 1000, status: 'processed', createdAt: LATE_16TH + 120 }],
      // ₹150 in, ₹10 back to a customer, a ₹3.54 fee of which ₹0.54 is GST: ₹136.46 to the bank.
      settlements: [{ id: 'setl_1', amount: 13646, fees: 354, tax: 54, utr: 'UTR123456', status: 'processed', createdAt: LATE_16TH + DAY }],
    });
    expect(rows.map((r) => [r.key, r.row.date.toISOString().slice(0, 10), r.row.description, r.row.reference, r.row.deposit.toFixed(2), r.row.withdrawal.toFixed(2)])).toEqual([
      ['razorpay:payment:pay_1', '2026-11-17', 'Razorpay payment pay_1 (upi)', 'pay_1', '100.00', '0.00'],
      ['razorpay:payment:pay_2', '2026-11-17', 'Razorpay payment pay_2 (card)', 'pay_2', '50.00', '0.00'],
      ['razorpay:refund:rfnd_1', '2026-11-17', 'Razorpay refund rfnd_1 of payment pay_2', 'rfnd_1', '0.00', '10.00'],
      ['razorpay:settlement:setl_1', '2026-11-18', 'Razorpay settlement setl_1 to the bank, UTR UTR123456', 'UTR123456', '0.00', '136.46'],
      ['razorpay:settlement:setl_1:fee', '2026-11-18', 'Razorpay fee, settlement setl_1', 'setl_1', '0.00', '3.00'],
      ['razorpay:settlement:setl_1:tax', '2026-11-18', 'GST on Razorpay fee, settlement setl_1', 'setl_1', '0.00', '0.54'],
    ]);
    const net = rows.reduce((sum, r) => sum.add(r.row.deposit).sub(r.row.withdrawal), new Prisma.Decimal(0));
    expect(net.toFixed(2)).toBe('0.00');
  });

  it('leaves out what did not happen: payments not captured or not in rupees, refunds that failed, settlements not processed', () => {
    const rows = razorpayStatementRows({
      payments: [
        payment('pay_ok', 100, LATE_16TH),
        payment('pay_refunded', 100, LATE_16TH, { status: 'refunded' }),
        payment('pay_auth', 100, LATE_16TH, { status: 'authorized' }),
        payment('pay_failed', 100, LATE_16TH, { status: 'failed' }),
        payment('pay_usd', 100, LATE_16TH, { currency: 'USD' }),
      ],
      // Razorpay takes a refund from the balance when it is made: a pending one is a line, a failed one is not.
      refunds: [
        { id: 'rfnd_pending', paymentId: 'pay_ok', amount: 100, status: 'pending', createdAt: LATE_16TH },
        { id: 'rfnd_failed', paymentId: 'pay_ok', amount: 100, status: 'failed', createdAt: LATE_16TH },
      ],
      settlements: [{ id: 'setl_new', amount: 100, fees: 0, tax: 0, utr: null, status: 'created', createdAt: LATE_16TH }],
    });
    expect(rows.map((r) => r.key)).toEqual(['razorpay:payment:pay_ok', 'razorpay:payment:pay_refunded', 'razorpay:refund:rfnd_pending']);
  });

  it("keys each line by the Razorpay id it comes from, so reading it again adds nothing, and a settlement without a UTR goes by its id", () => {
    const entries = { payments: [], refunds: [], settlements: [{ id: 'setl_2', amount: 5000, fees: 0, tax: 0, utr: null, status: 'processed', createdAt: LATE_16TH }] };
    const once = razorpayStatementRows(entries);
    expect(razorpayStatementRows(entries).map((r) => r.key)).toEqual(once.map((r) => r.key));
    // No fee, no fee lines.
    expect(once).toEqual([expect.objectContaining({ key: 'razorpay:settlement:setl_2', row: expect.objectContaining({ reference: 'setl_2', description: 'Razorpay settlement setl_2 to the bank' }) })]);
  });

  it("knows India's day", () => {
    expect(indianDay(Date.UTC(2026, 10, 16, 18, 29, 59) / 1000).toISOString()).toBe('2026-11-16T00:00:00.000Z');
    expect(indianDay(Date.UTC(2026, 10, 16, 18, 30, 0) / 1000).toISOString()).toBe('2026-11-17T00:00:00.000Z');
  });
});
