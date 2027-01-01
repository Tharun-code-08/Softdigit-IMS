import { WhatsAppIntakeDocType } from '@prisma/client';
import { IntakeEvaluateService, type PaymentMatches } from './intake-evaluate.service';
import type { PaymentReceiptData } from './intake.schemas';

const COMPANY = '00000000-0000-4000-8000-000000000001';

/** What is still owed on a bill counts its credit notes: part of it came back, so less is left to pay. */
describe('a payment photo for a bill with a credit note', () => {
  const bill = (number: string, totalValue: number, paidValue: number, creditedValue: number) => ({ id: number, invoiceNumber: number, customerId: 'c-1', status: 'ISSUED', totalValue, paidValue, creditedValue, shopId: 's-1' });

  async function evaluate(bills: ReturnType<typeof bill>[], amount: number, invoiceNumber: string | null) {
    const select = jest.fn();
    const prisma = {
      customer: { findMany: jest.fn().mockResolvedValue([{ id: 'c-1', customerName: 'Anand Stores', taxId: null, phone: null, shopId: 's-1' }]) },
      invoiceHeader: {
        findFirst: jest.fn(async (args: { select: object }) => (select(args.select), bills.find((b) => b.invoiceNumber === invoiceNumber) ?? null)),
        findMany: jest.fn(async (args: { select: object }) => (select(args.select), bills)),
      },
      paymentReceipt: { findFirst: jest.fn().mockResolvedValue(null) },
    };
    const photo: PaymentReceiptData = { payer: { name: 'Anand Stores', gstin: null, phone: null, address: null }, amount, paymentDate: '2026-12-01', method: 'UPI', reference: 'UTR-1', invoiceNumber };
    const { matches, issues } = await new IntakeEvaluateService(prisma as never).evaluate(WhatsAppIntakeDocType.PAYMENT_RECEIPT, photo, { companyId: COMPANY, shopId: 's-1', senderCustomerId: 'c-1', today: new Date('2026-12-02T00:00:00Z') });
    for (const [asked] of select.mock.calls) expect(asked).toMatchObject({ creditedValue: true });
    return { matches: matches as PaymentMatches, codes: issues.map((issue) => issue.code) };
  }

  it('takes what is left after the credit, and stops the full amount', async () => {
    const left = await evaluate([bill('INV-1', 500, 0, 200)], 300, 'INV-1');
    expect(left.matches.invoice).toEqual({ id: 'INV-1', number: 'INV-1', openBalance: 300 });
    expect(left.codes).toEqual([]);
    expect((await evaluate([bill('INV-1', 500, 0, 200)], 500, 'INV-1')).codes).toEqual(['amount_over_balance']);
  });

  it('finds the bill by what is left on it, and never offers one that credits have settled', async () => {
    const bills = [bill('INV-1', 500, 0, 0), bill('INV-2', 900, 100.5, 299.5), bill('INV-3', 400, 100, 300)];
    const { matches, codes } = await evaluate(bills, 500, null);
    // INV-1 and INV-2 both have 500 left, so a person picks; INV-3 has nothing left.
    expect(matches.invoiceSuggestions).toEqual([{ id: 'INV-1', number: 'INV-1', openBalance: 500 }, { id: 'INV-2', number: 'INV-2', openBalance: 500 }]);
    expect(matches.invoice).toBeNull();
    expect(codes).toEqual(['invoice_unknown']);
    expect((await evaluate(bills.slice(1), 500, null)).matches.invoice?.number).toBe('INV-2');
  });
});
