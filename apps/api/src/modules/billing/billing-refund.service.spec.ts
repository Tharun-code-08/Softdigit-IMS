import { Prisma } from '@prisma/client';
import { BillingRefundService } from './billing-refund.service';

function setup(opts: { payment?: Record<string, unknown> | null; onboarding?: boolean; duplicate?: boolean; byHand?: boolean } = {}) {
  const payment = opts.payment === undefined
    ? { id: 'p1', companyId: 'c1', razorpayOrderId: 'order1', amountPaise: 3_540_000, taxPaise: 540_000, refundedPaise: 0, invoiceId: 'i1', company: { companyName: 'Acme' } }
    : opts.payment;
  const prisma = {
    subscriptionPayment: { findFirst: jest.fn().mockResolvedValue(payment), findUnique: jest.fn().mockResolvedValue(payment), findUniqueOrThrow: jest.fn().mockResolvedValue(payment), update: jest.fn() },
    subscriptionInvoice: { findUniqueOrThrow: jest.fn().mockResolvedValue({ id: 'i1', totalPaise: 3_540_000 }) },
    signupIntent: { findUnique: jest.fn().mockResolvedValue(opts.onboarding ? { id: 'int1' } : null) },
    idempotencyKey: {
      create: jest.fn(async () => {
        if (opts.duplicate || opts.byHand) throw new Prisma.PrismaClientKnownRequestError('dup', { code: 'P2002', clientVersion: 'x' });
        return {};
      }),
      updateMany: jest.fn().mockResolvedValue({ count: opts.byHand ? 1 : 0 }),
    },
    $queryRaw: jest.fn(),
    $executeRaw: jest.fn().mockResolvedValue(1),
    $transaction: jest.fn((work: (tx: unknown) => Promise<unknown>): Promise<unknown> => work(prisma)),
  };
  const onboarding = { refund: jest.fn() };
  const invoices = { createCreditNote: jest.fn().mockResolvedValue({ id: 'cn1' }) };
  const revenue = { onPaymentRefunded: jest.fn().mockResolvedValue(undefined) };
  return { service: new BillingRefundService(prisma as never, onboarding as never, invoices as never, revenue as never), prisma, onboarding, invoices, revenue };
}

describe('BillingRefundService.recordRefund', () => {
  it('records the refunded amount, adds it to the history and tells the admins, without touching the plan', async () => {
    const { service, prisma, revenue, onboarding } = setup();
    await expect(service.recordRefund({ razorpayPaymentId: 'pay_1', refundId: 'rfnd_1', amountPaise: 1_000_000 })).resolves.toBe('recorded');
    expect(prisma.subscriptionPayment.update).toHaveBeenCalledWith({ where: { id: 'p1' }, data: { refundedPaise: 1_000_000, refundedAt: expect.any(Date) } });
    const sql = prisma.$executeRaw.mock.calls[0][0] as Prisma.Sql;
    expect(sql.strings.join('?')).toContain('status_history');
    expect(sql.values).toEqual(expect.arrayContaining(['order1', 'partially_refunded']));
    expect(revenue.onPaymentRefunded).toHaveBeenCalledWith(expect.objectContaining({ companyId: 'c1', refundedPaise: 1_000_000, totalPaise: 3_540_000 }));
    expect(onboarding.refund).not.toHaveBeenCalled();
  });

  it('records it once however often the event is delivered', async () => {
    const { service, prisma, revenue } = setup({ duplicate: true });
    await expect(service.recordRefund({ razorpayPaymentId: 'pay_1', refundId: 'rfnd_1', amountPaise: 1_000 })).resolves.toBe('duplicate');
    expect(prisma.subscriptionPayment.update).not.toHaveBeenCalled();
    expect(revenue.onPaymentRefunded).not.toHaveBeenCalled();
  });

  it('never records more than was paid, and calls a full refund refunded', async () => {
    const { service, prisma } = setup({ payment: { id: 'p1', companyId: 'c1', razorpayOrderId: 'o', amountPaise: 1_000, taxPaise: 0, refundedPaise: 600, company: { companyName: 'A' } } });
    await service.recordRefund({ razorpayPaymentId: 'pay_1', refundId: 'r2', amountPaise: 900 });
    expect(prisma.subscriptionPayment.update).toHaveBeenCalledWith(expect.objectContaining({ data: expect.objectContaining({ refundedPaise: 1_000 }) }));
    expect((prisma.$executeRaw.mock.calls[0][0] as Prisma.Sql).values).toContain('refunded');
  });

  it('ignores a payment it does not know', async () => {
    const { service, prisma } = setup({ payment: null });
    await expect(service.recordRefund({ razorpayPaymentId: 'pay_x', refundId: 'r', amountPaise: 1 })).resolves.toBe('unknown_payment');
    expect(prisma.idempotencyKey.create).not.toHaveBeenCalled();
  });

  it('still suspends a workspace whose only purchase was the onboarding payment', async () => {
    const { service, onboarding } = setup({ onboarding: true });
    await service.recordRefund({ razorpayPaymentId: 'pay_1', refundId: 'r', amountPaise: 3_540_000 });
    expect(onboarding.refund).toHaveBeenCalledWith('pay_1', { isWhole: true });
  });

  it.each<[string, number, number | null, boolean]>([
    ['a part', 0, 1_000, false], ['the rest', 3_539_000, 1_000, true], ['another part', 1_000, 1_000, false], ['more than the rest', 3_539_000, 9_000, true], ['everything, without an amount', 1_000, null, true], ['one after everything was refunded', 3_540_000, 1_000, true],
  ])('of an onboarding payment, says whether everything is refunded now: %s', async (_, refundedPaise, amountPaise, isWhole) => {
    const { service, onboarding } = setup({ onboarding: true, payment: { id: 'p1', companyId: 'c1', razorpayOrderId: 'order1', amountPaise: 3_540_000, taxPaise: 540_000, refundedPaise, company: { companyName: 'Acme' } } });
    await service.recordRefund({ razorpayPaymentId: 'pay_1', refundId: 'r', amountPaise });
    expect(onboarding.refund).toHaveBeenCalledWith('pay_1', { isWhole });
  });

  it.each<[string, number, boolean]>([['everything', 3_540_000, true], ['a part', 1_000, false]])('one that was recorded by hand before is not counted again: %s', async (_, refundedPaise, isWhole) => {
    const { service, prisma, onboarding, revenue } = setup({ onboarding: true, byHand: true, payment: { id: 'p1', companyId: 'c1', razorpayOrderId: 'order1', amountPaise: 3_540_000, taxPaise: 540_000, refundedPaise, company: { companyName: 'Acme' } } });
    await expect(service.recordRefund({ razorpayPaymentId: 'pay_1', refundId: 'r', amountPaise: refundedPaise })).resolves.toBe('duplicate');
    expect(prisma.subscriptionPayment.update).not.toHaveBeenCalled();
    expect(revenue.onPaymentRefunded).not.toHaveBeenCalled();
    expect(onboarding.refund.mock.calls).toEqual(isWhole ? [['pay_1', { isWhole: true }]] : []);
  });
});

describe('BillingRefundService.issueCreditNote', () => {
  it('splits the refund into price and GST as the payment was charged', async () => {
    const { service, invoices } = setup();
    await service.issueCreditNote({ paymentId: 'p1', refundedPaise: 1_770_000 });
    expect(invoices.createCreditNote).toHaveBeenCalledWith({ original: expect.objectContaining({ id: 'i1' }), amountPaise: 1_500_000, taxPaise: 270_000, reason: undefined }, undefined);
  });

  it('caps the credit at what was paid and refuses a payment with no invoice', async () => {
    const { service, invoices } = setup();
    await service.issueCreditNote({ paymentId: 'p1', refundedPaise: 99_999_999 });
    expect(invoices.createCreditNote).toHaveBeenCalledWith(expect.objectContaining({ amountPaise: 3_000_000, taxPaise: 540_000 }), undefined);
    const none = setup({ payment: { id: 'p1', companyId: 'c1', invoiceId: null, amountPaise: 1, taxPaise: 0 } });
    await expect(none.service.issueCreditNote({ paymentId: 'p1', refundedPaise: 1 })).rejects.toThrow('no invoice');
  });
});
