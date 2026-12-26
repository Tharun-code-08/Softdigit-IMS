import { BillingRefundService } from './billing-refund.service';

function setup(opts: { payment?: Record<string, unknown> | null; duplicate?: boolean; byHand?: boolean } = {}) {
  const payment = opts.payment === undefined
    ? { id: 'p1', companyId: 'c1', razorpayOrderId: 'order1', amountPaise: 3_540_000, taxPaise: 540_000, refundedPaise: 0, invoiceId: 'i1', company: { companyName: 'Acme' } }
    : opts.payment;
  const prisma = {
    subscriptionPayment: { findFirst: jest.fn().mockResolvedValue(payment), findUnique: jest.fn().mockResolvedValue(payment), findUniqueOrThrow: jest.fn().mockResolvedValue(payment), update: jest.fn() },
    subscriptionInvoice: { findUniqueOrThrow: jest.fn().mockResolvedValue({ id: 'i1', totalPaise: 3_540_000 }), count: jest.fn().mockResolvedValue(0) },
    idempotencyKey: {
      findUnique: jest.fn().mockResolvedValue(opts.byHand ? { result: { paymentId: 'p1', recordedBy: 'control-center' } } : opts.duplicate ? { result: { paymentId: 'p1' } } : null),
      create: jest.fn(),
      update: jest.fn(),
    },
    $queryRaw: jest.fn(),
    $executeRaw: jest.fn().mockResolvedValue(1),
    $transaction: jest.fn((work: (tx: unknown) => Promise<unknown>): Promise<unknown> => work(prisma)),
  };
  const onboarding = { refund: jest.fn().mockResolvedValue(false) };
  const invoices = { createCreditNote: jest.fn().mockResolvedValue({ id: 'cn1' }) };
  const revenue = { onPaymentRefunded: jest.fn().mockResolvedValue(undefined) };
  const subscriptions = { clearWriteBlockCache: jest.fn() };
  return { service: new BillingRefundService(prisma as never, onboarding as never, invoices as never, revenue as never, subscriptions as never), prisma, onboarding, invoices, revenue, subscriptions };
}

/** The lines that were added to the history of the payment. */
const lines = (prisma: ReturnType<typeof setup>['prisma']) => prisma.$executeRaw.mock.calls.map(([, entry]) => JSON.parse(entry as string) as Record<string, unknown>);

/** A payment of ₹35,400 for which the Control Center has recorded the refund "r". What else is refunded came from the provider. */
const recordedByHand = (refundedPaise: number, amountPaise: number) => ({
  id: 'p1', companyId: 'c1', razorpayOrderId: 'order1', amountPaise: 3_540_000, taxPaise: 540_000, refundedPaise, refundedAt: new Date('2027-01-05T06:30:00Z'), status: 'paid', invoiceId: 'i1',
  company: { companyName: 'Acme', subscriptionStatus: 'ACTIVE' },
  statusHistory: [
    { status: 'paid', source: 'onboarding' }, { status: 'partially_refunded', source: 'control-center', amountPaise, reference: 'r' },
    ...(refundedPaise > amountPaise ? [{ status: 'partially_refunded', source: 'razorpay-webhook', amountPaise: refundedPaise - amountPaise, reference: 'other' }] : []),
  ],
});

describe('BillingRefundService.recordRefund', () => {
  it('records the refunded amount, adds it to the history and tells the admins, without touching the plan', async () => {
    const { service, prisma, revenue, onboarding } = setup();
    await expect(service.recordRefund({ razorpayPaymentId: 'pay_1', refundId: 'rfnd_1', amountPaise: 1_000_000 })).resolves.toBe('recorded');
    expect(prisma.subscriptionPayment.update).toHaveBeenCalledWith({ where: { id: 'p1' }, data: { refundedPaise: 1_000_000, refundedAt: expect.any(Date) } });
    expect(lines(prisma)).toEqual([{ status: 'partially_refunded', at: expect.any(String), source: 'razorpay-webhook', amountPaise: 1_000_000, reference: 'rfnd_1' }]);
    expect(revenue.onPaymentRefunded).toHaveBeenCalledWith(expect.objectContaining({ companyId: 'c1', refundId: 'rfnd_1', isClosed: false, recordedPaise: null, refundedPaise: 1_000_000, totalPaise: 3_540_000 }));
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
    expect(lines(prisma)).toEqual([expect.objectContaining({ status: 'refunded', amountPaise: 900 })]);
  });

  it('ignores a payment it does not know', async () => {
    const { service, prisma } = setup({ payment: null });
    await expect(service.recordRefund({ razorpayPaymentId: 'pay_x', refundId: 'r', amountPaise: 1 })).resolves.toBe('unknown_payment');
    expect(prisma.$transaction).not.toHaveBeenCalled();
  });

  it('stores the id of the refund and its amount in one transaction, and reads the plan anew afterwards', async () => {
    const { service, prisma, subscriptions } = setup();
    prisma.$transaction.mockImplementation(async (work) => {
      const done = await work(prisma);
      expect(prisma.idempotencyKey.create).toHaveBeenCalledWith({ data: { key: 'razorpay:refund.processed:rfnd_1', scope: 'razorpay-webhook', result: { paymentId: 'p1' } } });
      expect(prisma.subscriptionPayment.update).toHaveBeenCalledTimes(1);
      expect(subscriptions.clearWriteBlockCache).not.toHaveBeenCalled();
      return done;
    });
    await service.recordRefund({ razorpayPaymentId: 'pay_1', refundId: 'rfnd_1', amountPaise: 1_000 });
    expect(subscriptions.clearWriteBlockCache).toHaveBeenCalledWith('c1');
  });

  it.each<[string, number, number | null, boolean[]]>([
    ['a part', 0, 1_000, []], ['another part', 1_000, 1_000, []], ['everything', 0, 3_540_000, [true]], ['the rest', 3_539_000, 1_000, [true]],
    ['more than the rest', 3_539_000, 9_000, [true]], ['everything, without an amount', 1_000, null, [true]], ['one after everything was refunded', 3_540_000, 1_000, [false]],
  ])('closes the workspace only when everything is refunded: %s', async (_, refundedPaise, amountPaise, closes) => {
    const { service, prisma, onboarding } = setup({ payment: { id: 'p1', companyId: 'c1', razorpayOrderId: 'order1', amountPaise: 3_540_000, taxPaise: 540_000, refundedPaise, company: { companyName: 'Acme' } } });
    await service.recordRefund({ razorpayPaymentId: 'pay_1', refundId: 'r', amountPaise });
    expect(onboarding.refund.mock.calls).toEqual(closes.map((isWholeSinceNow) => [prisma, 'p1', { isWholeSinceNow }]));
  });

  it.each<[string, number, boolean]>([['everything', 3_540_000, true], ['a part', 1_000, false]])('one that was recorded by hand before is not counted again: %s', async (_, refundedPaise, isWhole) => {
    const { service, prisma, onboarding, revenue } = setup({ byHand: true, payment: recordedByHand(refundedPaise, refundedPaise) });
    await expect(service.recordRefund({ razorpayPaymentId: 'pay_1', refundId: 'r', amountPaise: refundedPaise })).resolves.toBe('duplicate');
    expect(prisma.subscriptionPayment.update).not.toHaveBeenCalled();
    expect(lines(prisma)).toEqual([]);
    expect(revenue.onPaymentRefunded).not.toHaveBeenCalled();
    expect(onboarding.refund.mock.calls).toEqual(isWhole ? [[prisma, 'p1', { isWholeSinceNow: false }]] : []);
    expect(prisma.idempotencyKey.update).toHaveBeenCalledWith({ where: { key: 'razorpay:refund.processed:r' }, data: { result: { paymentId: 'p1' } } });
  });

  it('tells the admins when the message about one recorded by hand closes the workspace', async () => {
    const { service, onboarding, revenue } = setup({ byHand: true, payment: recordedByHand(3_540_000, 3_540_000) });
    onboarding.refund.mockResolvedValue(true);
    await service.recordRefund({ razorpayPaymentId: 'pay_1', refundId: 'r', amountPaise: 3_540_000 });
    expect(revenue.onPaymentRefunded.mock.calls).toEqual([[{ companyId: 'c1', companyName: 'Acme', paymentId: 'p1', refundId: 'r', isWhole: true, isClosed: true, recordedPaise: null, refundedPaise: 3_540_000, totalPaise: 3_540_000, wrongPayment: null, hasCreditNotes: false }]]);
  });

  it.each<[string, number, number, number, number, string]>([
    // refunded in all, of it recorded by hand for this one, the amount of the provider, refunded in all afterwards
    ['less', 1_500_000, 1_000_000, 900_000, 1_400_000, 'partially_refunded'], ['more', 1_500_000, 1_000_000, 1_200_000, 1_700_000, 'partially_refunded'],
    ['less than everything', 3_540_000, 3_540_000, 3_000_000, 3_000_000, 'partially_refunded'], ['everything', 3_000_000, 3_000_000, 3_540_000, 3_540_000, 'refunded'],
  ])('the amount of the provider counts when another one was recorded by hand, and the admins are told: %s', async (_, before, recordedPaise, amountPaise, refundedPaise, status) => {
    const { service, prisma, onboarding, revenue } = setup({ byHand: true, payment: recordedByHand(before, recordedPaise) });
    await expect(service.recordRefund({ razorpayPaymentId: 'pay_1', refundId: 'r', amountPaise })).resolves.toBe('duplicate');
    // The day that was typed stays.
    expect(prisma.subscriptionPayment.update.mock.calls).toEqual([[{ where: { id: 'p1' }, data: { refundedPaise, refundedAt: new Date('2027-01-05T06:30:00Z') } }]]);
    expect(lines(prisma)).toEqual([expect.objectContaining({ status, source: 'razorpay-webhook', amountPaise, reference: 'r' })]);
    expect(onboarding.refund).toHaveBeenCalledTimes(status === 'refunded' ? 1 : 0);
    expect(revenue.onPaymentRefunded).toHaveBeenCalledWith(expect.objectContaining({ refundId: 'r', recordedPaise, refundedPaise: amountPaise }));
  });

  it.each<[string, string, string, boolean]>([
    ['closed by a refund', 'refunded', 'SUSPENDED', true], ['opened again since', 'refunded', 'ACTIVE', false], ['suspended by something else', 'paid', 'SUSPENDED', false],
  ])('says after a correction below the whole amount whether the workspace is closed: %s', async (_, status, subscriptionStatus, isClosed) => {
    const { service, revenue } = setup({ byHand: true, payment: { ...recordedByHand(3_540_000, 2_000_000), status, company: { companyName: 'Acme', subscriptionStatus } } });
    await service.recordRefund({ razorpayPaymentId: 'pay_1', refundId: 'r', amountPaise: 1_000_000 });
    expect(revenue.onPaymentRefunded).toHaveBeenCalledWith(expect.objectContaining({ isWhole: false, isClosed, recordedPaise: 2_000_000 }));
  });

  it.each([[1, true], [0, false]])('a corrected amount asks for a look at the credit notes when there are any: %s', async (count, hasCreditNotes) => {
    const { service, prisma, revenue } = setup({ byHand: true, payment: recordedByHand(1_000_000, 1_000_000) });
    prisma.subscriptionInvoice.count.mockResolvedValue(count);
    await service.recordRefund({ razorpayPaymentId: 'pay_1', refundId: 'r', amountPaise: 900_000 });
    expect(prisma.subscriptionInvoice.count).toHaveBeenCalledWith({ where: { relatedInvoiceId: 'i1', documentType: 'CREDIT_NOTE' } });
    expect(revenue.onPaymentRefunded).toHaveBeenCalledWith(expect.objectContaining({ hasCreditNotes }));
  });

  it('counts a refund on the payment that the provider names, and takes it off the one on which it was recorded by hand', async () => {
    const { service, prisma, revenue } = setup();
    const right = { id: 'p1', amountPaise: 3_540_000, refundedPaise: 0, refundedAt: null, status: 'paid', statusHistory: [], invoiceId: null, company: null };
    const wrong = { ...recordedByHand(1_500_000, 1_000_000), id: 'p2', company: { companyName: 'Other', subscriptionStatus: 'ACTIVE' } };
    prisma.subscriptionPayment.findUniqueOrThrow.mockImplementation(async ({ where }: { where: { id: string } }) => (where.id === 'p2' ? wrong : right));
    prisma.idempotencyKey.findUnique.mockResolvedValue({ result: { paymentId: 'p2', recordedBy: 'control-center' } });
    prisma.subscriptionInvoice.count.mockResolvedValue(1);
    await expect(service.recordRefund({ razorpayPaymentId: 'pay_1', refundId: 'r', amountPaise: 900_000 })).resolves.toBe('recorded');
    expect(prisma.subscriptionPayment.update.mock.calls).toEqual([
      [{ where: { id: 'p2' }, data: { refundedPaise: 500_000, refundedAt: wrong.refundedAt } }],
      [{ where: { id: 'p1' }, data: { refundedPaise: 900_000, refundedAt: expect.any(Date) } }],
    ]);
    expect(lines(prisma)).toEqual([
      expect.objectContaining({ status: 'refund_removed', amountPaise: 0, reference: 'r' }), expect.objectContaining({ status: 'partially_refunded', amountPaise: 900_000, reference: 'r' }),
    ]);
    expect(prisma.idempotencyKey.update).toHaveBeenCalledWith({ where: { key: 'razorpay:refund.processed:r' }, data: { result: { paymentId: 'p1' } } });
    expect(revenue.onPaymentRefunded).toHaveBeenCalledWith(expect.objectContaining({ paymentId: 'p1', refundedPaise: 900_000, recordedPaise: null, wrongPayment: { companyName: 'Other', recordedPaise: 1_000_000, isClosed: false }, hasCreditNotes: true }));
  });

  it('keeps the mark of one recorded by hand when the workspace could not be closed', async () => {
    const { service, prisma, onboarding } = setup({ byHand: true, payment: recordedByHand(3_540_000, 3_540_000) });
    onboarding.refund.mockRejectedValue(new Error('gone'));
    await expect(service.recordRefund({ razorpayPaymentId: 'pay_1', refundId: 'r', amountPaise: 3_540_000 })).rejects.toThrow('gone');
    expect(prisma.idempotencyKey.update).not.toHaveBeenCalled();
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
