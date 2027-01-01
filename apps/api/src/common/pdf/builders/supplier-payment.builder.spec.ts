import { Prisma } from '@prisma/client';
import { buildSupplierPaymentPdfViewModel, renderSupplierPaymentHtml } from './supplier-payment.builder';

type Payment = Parameters<typeof buildSupplierPaymentPdfViewModel>[1];
const D = (n: number) => new Prisma.Decimal(n);

/** The payments of one supplier bill of 1,000, kept as the database would count them. */
function paymentsOf(rows: { amount: number; at: string; reversedAt?: string }[]) {
  const payments = rows.map((row, i) => ({ paymentNumber: `SPAY-${i + 1}`, amount: D(row.amount), createdAt: new Date(row.at), reversedAt: row.reversedAt ? new Date(row.reversedAt) : null }));
  const prisma = {
    shop: { findUnique: jest.fn().mockResolvedValue({ shopName: 'Main', address: 'Chennai', email: null, taxId: null, companyId: 'co-1', company: { companyName: 'Ravi & Sons', address: null, regionalSettings: { timeZone: 'Asia/Kolkata' } } }) },
    supplierPayment: {
      aggregate: jest.fn(async ({ where }: { where: { createdAt: { lte: Date }; reversedAt: null } }) => {
        const counted = payments.filter((row) => row.createdAt <= where.createdAt.lte && row.reversedAt === where.reversedAt);
        return { _sum: { amount: counted.length ? counted.reduce((sum, row) => sum.add(row.amount), D(0)) : null } };
      }),
    },
  };
  return async (index: number) => {
    const supplierBill = { id: 'bill-1', billNumber: 'SB-1', totalValue: D(1000), supplier: { supplierName: 'Kumar Traders' } };
    const payment = { id: `pay-${index}`, shopId: 'shop-1', paymentDate: new Date(2026, 11, 1), method: 'UPI', reference: null, remarks: null, reversalReason: 'Paid twice', supplierBill, ...payments[index] };
    const model = await buildSupplierPaymentPdfViewModel(prisma as never, payment as unknown as Payment);
    const shown = Object.fromEntries([...model.metaRows, ...model.totals].map((row) => [row.label, row.value]));
    return { model, shown, html: renderSupplierPaymentHtml(model) };
  };
}

describe('the PDF of a supplier payment', () => {
  it('reads as it always did while the payment stands', async () => {
    const payment = paymentsOf([{ amount: 400, at: '2026-12-01T05:00:00Z' }, { amount: 600, at: '2026-12-02T05:00:00Z' }]);
    const first = await payment(0);
    expect(first.model.documentTitle).toBe('SUPPLIER PAYMENT');
    expect(first.shown).toMatchObject({ 'Payment Type': 'Partial', 'Amount Paid': '₹400.00', 'Balance Due': '₹600.00' });
    expect(first.html).not.toMatch(/reversed/i);
    expect((await payment(1)).shown).toMatchObject({ 'Payment Type': 'Full', 'Balance Due': '₹0.00' });
  });

  it('says REVERSED on one that was taken back, and counts its money as owed', async () => {
    // Taken back at half past one at night in India, when the clock of the server is still on the day before.
    const only = await paymentsOf([{ amount: 1000, at: '2026-12-01T05:00:00Z', reversedAt: '2026-12-02T20:00:00Z' }])(0);
    expect(only.model.documentTitle).toBe('REVERSED SUPPLIER PAYMENT');
    expect(only.shown).toMatchObject({ Status: 'REVERSED on 03/12/2026', 'Amount Reversed': '₹1,000.00', 'Balance Due': '₹1,000.00', 'Balance on Bill': '₹1,000.00' });
    expect(only.shown).not.toHaveProperty('Amount Paid');
    expect(only.shown).not.toHaveProperty('Payment Type');
    // The reason is for the company, and a supplier may be given this page.
    expect(only.html).not.toContain('Paid twice');
  });

  it('leaves a reversed payment out of what a later one says was paid', async () => {
    const payment = paymentsOf([{ amount: 400, at: '2026-12-01T05:00:00Z', reversedAt: '2026-12-02T04:00:00Z' }, { amount: 600, at: '2026-12-02T05:00:00Z' }]);
    expect((await payment(1)).shown).toMatchObject({ 'Payment Type': 'Partial', 'Balance Due': '₹400.00' });
  });
});
