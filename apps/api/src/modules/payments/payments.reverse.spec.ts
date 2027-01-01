import { BadRequestException, ConflictException, ForbiddenException, type HttpException, NotFoundException } from '@nestjs/common';
import { InvoiceStatus, Prisma, RoleName } from '@prisma/client';
import { plainToInstance } from 'class-transformer';
import { validateSync } from 'class-validator';
import type { RequestUser } from '../../common/types/request-user';
import type { MirrorInput, VoucherLine } from '../accounting/posting/document-voucher.service';
import { ReversePaymentDto } from './dto/reverse-payment.dto';
import { PaymentsService } from './payments.service';

const D = (n: number | string) => new Prisma.Decimal(n);
const user = { id: 'u-1', role: RoleName.ACCOUNTANT, shopId: null, companyId: 'co-1', tenantShopIds: ['shop-1'], permissions: ['billing:write'] } as unknown as RequestUser;
const reason = 'Entered twice';

const invoiceRow = {
  id: 'inv-1', invoiceNumber: 'INV-1', customerId: 'cust-1', shopId: 'shop-1', status: InvoiceStatus.PAID as InvoiceStatus,
  totalValue: D(100), paidValue: D(100), creditedValue: D(0), currency: 'INR', fxRateUsed: null as Prisma.Decimal | null, fromTill: false, posShiftId: null as string | null,
  salesOrderId: null as string | null,
};
const receiptRow = {
  id: 'pay-1', receiptNumber: 'RCPT-1', shopId: 'shop-1', amount: D(40), method: 'UPI', fxRateUsed: null as Prisma.Decimal | null,
  paymentEntryId: null as string | null, reversedAt: null as Date | null,
};

type Setup = {
  receipt?: Partial<typeof receiptRow> | null;
  invoice?: Partial<typeof invoiceRow>;
  /** Handed back for returns on this invoice. */
  handedBack?: number;
  /** Another invoice of the same order. */
  other?: { paid: number; handedBack: number };
};

/** A receipt of 40 on a paid invoice of 100, and whatever a test changes of it. */
function setup(over: Setup = {}) {
  const payment = over.receipt === null ? null : { ...receiptRow, ...over.receipt, invoice: { ...invoiceRow, ...over.invoice } };
  const refunds = [{ invoiceId: 'inv-1', amount: over.handedBack }, { invoiceId: 'inv-2', amount: over.other?.handedBack }];
  const tx = {
    paymentReceipt: { findUnique: jest.fn().mockResolvedValue(payment), updateMany: jest.fn().mockResolvedValue({ count: 1 }) },
    invoiceHeader: {
      updateMany: jest.fn().mockResolvedValue({ count: 1 }),
      findMany: jest.fn().mockResolvedValue(over.other ? [{ id: 'inv-2', paidValue: D(over.other.paid) }] : []),
    },
    customerRefund: {
      aggregate: jest.fn(async ({ where }: { where: { invoiceId: { in: string[] } } }) => {
        const amounts = refunds.flatMap((row) => (row.amount !== undefined && where.invoiceId.in.includes(row.invoiceId) ? [row.amount] : []));
        return { _sum: { amount: amounts.length ? D(amounts.reduce((sum, amount) => sum + amount, 0)) : null } };
      }),
    },
    accountingSettings: { findUnique: jest.fn().mockResolvedValue({ baseCurrency: 'INR' }) },
  };
  const prisma = { $transaction: (work: (db: typeof tx) => unknown) => work(tx), paymentReceipt: tx.paymentReceipt };
  const audit = { logTenant: jest.fn().mockResolvedValue(undefined) };
  const subscriptions = { assertFeatureForShop: jest.fn().mockResolvedValue(undefined) };
  const outbox = { emit: jest.fn() };
  const documentEmail = { sendPaymentEmail: jest.fn() };
  const vouchers = {
    activeCompany: jest.fn().mockResolvedValue('co-1'),
    cashOrBankAccount: jest.fn().mockResolvedValue({ accountId: 'bank' }),
    reverseOrMirror: jest.fn().mockResolvedValue(null),
  };
  const service = new PaymentsService(prisma as never, audit as never, {} as never, subscriptions as never, {} as never, documentEmail as never, outbox as never, vouchers as never);
  const refusal = async () => {
    const error = (await service.reverse(user, 'pay-1', { reason }).catch((e: unknown) => e)) as HttpException;
    expect(tx.paymentReceipt.updateMany).not.toHaveBeenCalled();
    expect(vouchers.reverseOrMirror).not.toHaveBeenCalled();
    return [error.getStatus(), (error.getResponse() as { code?: string }).code];
  };
  const mirrored = async () => {
    const input = vouchers.reverseOrMirror.mock.calls[0][1] as MirrorInput;
    return (await (input.lines as () => Promise<VoucherLine[]>)()).map((line) => [line.key ?? line.accountId, line.amount.toFixed(2)]);
  };
  return { service, tx, audit, outbox, vouchers, subscriptions, documentEmail, refusal, mirrored };
}

describe('PaymentsService.reverse', () => {
  it('keeps the receipt and marks it, and the invoice is owed the money again', async () => {
    const { service, tx, audit, outbox, subscriptions } = setup();
    await expect(service.reverse(user, 'pay-1', { reason: `  ${reason} ` })).resolves.toEqual({
      ok: true, reversedPaymentId: 'pay-1', invoiceId: 'inv-1', paidValue: '60', status: InvoiceStatus.PARTIALLY_PAID,
    });
    expect(subscriptions.assertFeatureForShop).toHaveBeenCalledWith('shop-1', 'payments');
    expect(tx.invoiceHeader.updateMany).toHaveBeenCalledWith({
      where: { id: 'inv-1', paidValue: D(100), creditedValue: D(0) },
      data: { paidValue: D(60), status: InvoiceStatus.PARTIALLY_PAID, updatedById: 'u-1' },
    });
    expect(tx.paymentReceipt.updateMany).toHaveBeenCalledWith({
      where: { id: 'pay-1', reversedAt: null },
      data: { reversedAt: expect.any(Date), reversedById: 'u-1', reversalReason: reason, updatedById: 'u-1' },
    });
    expect(audit.logTenant).toHaveBeenCalledWith(user, expect.objectContaining({ entityType: 'PAYMENT_RECEIPT', entityId: 'pay-1', newValues: expect.objectContaining({ reversed: true, reason, paidValue: '60' }) }), tx);
    // Nobody is told that an invoice is no longer paid.
    expect(outbox.emit).not.toHaveBeenCalled();
  });

  it.each([
    ['nothing is left paid', { paidValue: D(40), status: InvoiceStatus.PARTIALLY_PAID }, InvoiceStatus.ISSUED],
    ['credit still settles a part', { paidValue: D(40), creditedValue: D(60) }, InvoiceStatus.PARTIALLY_PAID],
    ['credit still settles all of it', { paidValue: D(40), creditedValue: D(100) }, InvoiceStatus.PAID],
  ])('says what the invoice is when %s', async (_what, invoice, status) => {
    const { service } = setup({ invoice });
    await expect(service.reverse(user, 'pay-1', { reason })).resolves.toMatchObject({ status });
  });

  it('refuses with a code, and changes nothing', async () => {
    expect(await setup({ receipt: { reversedAt: new Date() } }).refusal()).toEqual([409, 'ALREADY_REVERSED']);
    expect(await setup({ receipt: { paymentEntryId: 'pe-1' } }).refusal()).toEqual([409, 'MADE_BY_PAYMENT_ENTRY']);
    expect(await setup({ invoice: { status: InvoiceStatus.VOID } }).refusal()).toEqual([400, 'INVOICE_VOID']);
    expect(await setup({ invoice: { fromTill: true } }).refusal()).toEqual([400, 'TILL_BILL']);
    expect(await setup({ invoice: { posShiftId: 'shift-1' } }).refusal()).toEqual([400, 'TILL_BILL']);
    expect(await setup({ handedBack: 60.01 }).refusal()).toEqual([400, 'MONEY_HANDED_BACK']);
    expect((await setup({ invoice: { paidValue: D(39) } }).refusal())[0]).toBe(409);
  });

  it('lets a receipt go back when what stays paid covers the money handed back', async () => {
    await expect(setup({ handedBack: 60 }).service.reverse(user, 'pay-1', { reason })).resolves.toMatchObject({ ok: true });
  });

  it('takes the invoices of one order together: money handed back for the order is written down on one of them', async () => {
    const invoice = { salesOrderId: 'so-1' };
    // 60 stays paid here and 50 on the other one: 110 for both.
    const tooMuch = setup({ invoice, other: { paid: 50, handedBack: 110.01 } });
    expect(await tooMuch.refusal()).toEqual([400, 'MONEY_HANDED_BACK']);
    expect(tooMuch.tx.invoiceHeader.findMany).toHaveBeenCalledWith({
      where: { salesOrderId: 'so-1', id: { not: 'inv-1' }, status: { not: InvoiceStatus.VOID } },
      select: { id: true, paidValue: true },
    });
    await expect(setup({ invoice, other: { paid: 50, handedBack: 110 } }).service.reverse(user, 'pay-1', { reason })).resolves.toMatchObject({ ok: true });
    // What was handed back on this one alone is still measured by what stays paid on it.
    expect(await setup({ invoice, handedBack: 61, other: { paid: 500, handedBack: 0 } }).refusal()).toEqual([400, 'MONEY_HANDED_BACK']);
  });

  it('is for a receipt there is, in a shop of the person', async () => {
    await expect(setup({ receipt: null }).service.reverse(user, 'pay-1', { reason })).rejects.toBeInstanceOf(NotFoundException);
    const elsewhere = setup({ receipt: { shopId: 'shop-2' } });
    await expect(elsewhere.service.reverse(user, 'pay-1', { reason })).rejects.toBeInstanceOf(ForbiddenException);
    expect(elsewhere.tx.invoiceHeader.updateMany).not.toHaveBeenCalled();
  });

  it('lets one of two through, and never takes the money off twice', async () => {
    const changed = setup();
    changed.tx.invoiceHeader.updateMany.mockResolvedValue({ count: 0 });
    await expect(changed.service.reverse(user, 'pay-1', { reason })).rejects.toBeInstanceOf(ConflictException);
    expect(changed.tx.paymentReceipt.updateMany).not.toHaveBeenCalled();

    const second = setup();
    second.tx.paymentReceipt.updateMany.mockResolvedValue({ count: 0 });
    await expect(second.service.reverse(user, 'pay-1', { reason })).rejects.toMatchObject({ response: { code: 'ALREADY_REVERSED' } });
    expect(second.vouchers.reverseOrMirror).not.toHaveBeenCalled();
  });

  it('undoes the posting of the receipt in the books, today', async () => {
    const { service, vouchers, mirrored } = setup();
    await service.reverse(user, 'pay-1', { reason });
    const input = vouchers.reverseOrMirror.mock.calls[0][1] as MirrorInput;
    expect(input).toMatchObject({ shopId: 'shop-1', sourceType: 'PAYMENT_RECEIPT', sourceId: 'pay-1', originalEvent: 'POST', event: 'REVERSE', reference: 'RCPT-1', description: `Receipt RCPT-1 reversed: ${reason}` });
    expect(input.postingDate).toBeUndefined();
    // The bank account is looked up only for a receipt the books never had: an account closed since stops nothing else.
    expect(vouchers.cashOrBankAccount).not.toHaveBeenCalled();
    expect(await mirrored()).toEqual([['bank', '40.00'], ['debtors', '-40.00']]);
  });

  it('works a foreign-currency receipt out at its own rate and its invoice’s', async () => {
    const { service, mirrored } = setup({ receipt: { fxRateUsed: D('83.5') }, invoice: { currency: 'USD', fxRateUsed: D(83) } });
    await service.reverse(user, 'pay-1', { reason });
    expect(await mirrored()).toEqual([['bank', '3340.00'], ['debtors', '-3320.00'], ['exchange_gain_loss', '-20.00']]);
  });

  it('needs a reason of 3 to 500 letters', async () => {
    const faults = (body: object) => validateSync(plainToInstance(ReversePaymentDto, body)).length;
    expect([{}, { reason: 'no' }, { reason: 'x'.repeat(501) }, { reason: 7 }].map(faults)).toEqual([1, 1, 1, 1]);
    expect(faults({ reason: 'x'.repeat(500) })).toBe(0);
    const { service, tx } = setup();
    await expect(service.reverse(user, 'pay-1', { reason: ' a  ' })).rejects.toBeInstanceOf(BadRequestException);
    expect(tx.paymentReceipt.findUnique).not.toHaveBeenCalled();
  });
});

describe('PaymentsService.sendToCustomer', () => {
  it('sends no receipt that was reversed', async () => {
    const { service, documentEmail } = setup({ receipt: { reversedAt: new Date() } });
    await expect(service.sendToCustomer(user, 'pay-1')).rejects.toThrow('A reversed receipt cannot be sent');
    expect(documentEmail.sendPaymentEmail).not.toHaveBeenCalled();
  });
});
