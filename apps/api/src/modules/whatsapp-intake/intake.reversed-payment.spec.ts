import { WhatsAppIntakeDocType, WhatsAppIntakeSenderKind, WhatsAppIntakeStatus } from '@prisma/client';
import { fakePrisma } from './__fixtures__/fake-prisma';
import { IntakeEvaluateService } from './intake-evaluate.service';
import type { PaymentReceiptData } from './intake.schemas';
import { IntakeService } from './intake.service';

const COMPANY = '00000000-0000-4000-8000-000000000001';
const photo: PaymentReceiptData = { payer: { name: 'Anand Stores', gstin: null, phone: null, address: null }, amount: 500, paymentDate: '2026-12-01', method: 'UPI', reference: 'UTR-1', invoiceNumber: 'INV-1' };

/** The photo of a payment whose receipt was reversed may be sent again: nothing of it counts any more. */
describe('a payment photo sent again', () => {
  it('is a payment already recorded only while its receipt stands', async () => {
    const receipts = [{ id: 'r-1', reference: 'UTR-1', invoiceId: 'i-1', reversedAt: null as Date | null }];
    const prisma = {
      customer: { findMany: jest.fn().mockResolvedValue([{ id: 'c-1', customerName: 'Anand Stores', taxId: null, phone: null, shopId: 's-1' }]) },
      invoiceHeader: { findFirst: jest.fn().mockResolvedValue({ id: 'i-1', invoiceNumber: 'INV-1', customerId: 'c-1', status: 'ISSUED', totalValue: 500, paidValue: 0, shopId: 's-1' }) },
      paymentReceipt: { findFirst: jest.fn(async ({ where }: { where: object }) => receipts.find((row) => Object.entries(where).every(([key, value]) => row[key as keyof typeof row] === value)) ?? null) },
    };
    const codes = async () =>
      (await new IntakeEvaluateService(prisma as never).evaluate(WhatsAppIntakeDocType.PAYMENT_RECEIPT, photo, { companyId: COMPANY, shopId: 's-1', senderCustomerId: 'c-1', today: new Date('2026-12-02T00:00:00Z') })).issues.map((issue) => issue.code);
    expect(await codes()).toEqual(['duplicate_payment']);
    receipts[0].reversedAt = new Date();
    expect(await codes()).toEqual([]);
  });

  it('is a document already sent only while the receipt it made stands', async () => {
    const prisma = fakePrisma();
    const evaluator = { evaluate: jest.fn(async () => ({ matches: {}, issues: [], confidence: 1, summary: 'Payment' })) };
    const engine = new IntakeService(prisma as never, {} as never, {} as never, {} as never, {} as never, evaluator as never, {} as never, {} as never, {} as never);
    const sent = (waMessageId: string, more: object) =>
      prisma.whatsAppIntakeDocument.create({ data: { companyId: COMPANY, waMessageId, senderKind: WhatsAppIntakeSenderKind.STAFF, docType: WhatsAppIntakeDocType.PAYMENT_RECEIPT, extracted: photo, ...more } });
    const receipt = await prisma.paymentReceipt.create({ data: { receiptNumber: 'RCPT-1' } });
    await sent('first', { status: WhatsAppIntakeStatus.APPLIED, appliedRefs: { paymentId: receipt.id } });
    const again = await sent('again', { status: WhatsAppIntakeStatus.EXTRACTED });
    const codes = async () => (await engine.check(String(again.id)))!.issues.map((issue) => issue.code);

    expect(await codes()).toEqual(['duplicate_document']);
    prisma.paymentReceipt.rows[0].reversedAt = new Date();
    expect(await codes()).toEqual([]);
    // Another copy of the photo that still waits is one too many, whatever became of the first.
    await sent('waiting', { status: WhatsAppIntakeStatus.AWAITING_CONFIRMATION });
    expect(await codes()).toEqual(['duplicate_document']);
  });
});
