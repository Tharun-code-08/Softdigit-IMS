import { Prisma } from '@prisma/client';
import { buildPaymentReceiptPdfViewModel, renderPaymentReceiptHtml } from './payment-receipt.builder';

type Payment = Parameters<typeof buildPaymentReceiptPdfViewModel>[1];
const D = (n: number) => new Prisma.Decimal(n);

/** The receipts of one invoice of 1,000, kept as the database would count them. */
function receiptsOf(rows: { amount: number; at: string; reversedAt?: string }[]) {
  const receipts = rows.map((row, i) => ({ receiptNumber: `RCPT-${i + 1}`, amount: D(row.amount), createdAt: new Date(row.at), reversedAt: row.reversedAt ? new Date(row.reversedAt) : null }));
  const prisma = {
    shop: { findUnique: jest.fn().mockResolvedValue({ shopName: 'Main', address: 'Chennai', email: null, taxId: null, companyId: 'co-1', company: { companyName: 'Ravi & Sons', address: null, regionalSettings: { timeZone: 'Asia/Kolkata' } } }) },
    paymentReceipt: {
      aggregate: jest.fn(async ({ where }: { where: { createdAt: { lte: Date }; reversedAt: null } }) => {
        const counted = receipts.filter((row) => row.createdAt <= where.createdAt.lte && row.reversedAt === where.reversedAt);
        return { _sum: { amount: counted.length ? counted.reduce((sum, row) => sum.add(row.amount), D(0)) : null } };
      }),
    },
  };
  return async (index: number) => {
    const invoice = { id: 'inv-1', invoiceNumber: 'INV-1', totalValue: D(1000), walkInName: null, walkInPhone: null, customer: { customerName: 'Anand Stores' } };
    const payment = { id: `pay-${index}`, shopId: 'shop-1', receiptDate: new Date(2026, 11, 1), method: 'UPI', reference: null, remarks: null, reversalReason: 'Entered twice', invoice, ...receipts[index] };
    const model = await buildPaymentReceiptPdfViewModel(prisma as never, payment as unknown as Payment);
    const rows = Object.fromEntries([...model.metaRows, ...model.totals].map((row) => [row.label, row.value]));
    return { model, rows, html: renderPaymentReceiptHtml(model) };
  };
}

describe('the PDF of a receipt', () => {
  it('reads as it always did while the receipt stands', async () => {
    const receipt = receiptsOf([{ amount: 400, at: '2026-12-01T05:00:00Z' }, { amount: 600, at: '2026-12-02T05:00:00Z' }]);
    const first = await receipt(0);
    expect(first.model.documentTitle).toBe('PAYMENT RECEIPT');
    expect(first.rows).toMatchObject({ 'Payment Type': 'Partial', 'Amount Paid': '₹400.00', 'Balance Due': '₹600.00', 'Amount Received': '₹400.00' });
    expect(first.html).not.toMatch(/reversed/i);
    expect((await receipt(1)).rows).toMatchObject({ 'Payment Type': 'Full', 'Balance Due': '₹0.00' });
  });

  it('says REVERSED on one that was taken back, and counts its money as owed', async () => {
    // Taken back at half past one at night in India, when the clock of the server is still on the day before.
    const only = await receiptsOf([{ amount: 1000, at: '2026-12-01T05:00:00Z', reversedAt: '2026-12-02T20:00:00Z' }])(0);
    expect(only.model.documentTitle).toBe('REVERSED RECEIPT');
    expect(only.rows).toMatchObject({ Status: 'REVERSED on 03/12/2026', 'Amount Reversed': '₹1,000.00', 'Balance Due': '₹1,000.00', 'Balance on Invoice': '₹1,000.00' });
    expect(only.rows).not.toHaveProperty('Amount Received');
    expect(only.html).toContain('Receipt Number');
    // The reason is for the company, and a customer may be given this page.
    expect(only.html).not.toContain('Entered twice');
  });

  it('leaves a reversed receipt out of what a later one says was paid', async () => {
    const receipt = receiptsOf([{ amount: 400, at: '2026-12-01T05:00:00Z', reversedAt: '2026-12-02T04:00:00Z' }, { amount: 600, at: '2026-12-02T05:00:00Z' }]);
    expect((await receipt(1)).rows).toMatchObject({ 'Payment Type': 'Partial', 'Balance Due': '₹400.00' });
  });
});
