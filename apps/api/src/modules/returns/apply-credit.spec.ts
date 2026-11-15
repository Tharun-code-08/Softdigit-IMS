import { BadRequestException, ConflictException } from '@nestjs/common';
import { CreditNoteStatus, InvoiceStatus, Prisma } from '@prisma/client';
import { applyCreditToInvoice } from './returns.service';

const D = (v: string | number) => new Prisma.Decimal(v);

function mockTx(over: { note?: object; invoice?: object; invCount?: number; cnCount?: number } = {}) {
  const note = { id: 'cn', customerId: 'c', shopId: 's', status: CreditNoteStatus.ISSUED, amount: D(118), appliedAmt: D(0), ...over.note };
  const invoice = {
    id: 'inv', customerId: 'c', shopId: 's', status: InvoiceStatus.PARTIALLY_PAID,
    totalValue: D(236), paidValue: D(100), creditedValue: D(0), ...over.invoice,
  };
  return {
    creditNote: { findUniqueOrThrow: jest.fn().mockResolvedValue(note), updateMany: jest.fn().mockResolvedValue({ count: over.cnCount ?? 1 }) },
    invoiceHeader: { findUniqueOrThrow: jest.fn().mockResolvedValue(invoice), updateMany: jest.fn().mockResolvedValue({ count: over.invCount ?? 1 }) },
    // A company without regional settings: the base currency is INR (6.1b's guard looks it up).
    shop: { findUnique: jest.fn().mockResolvedValue({ companyId: null }) },
    // No revenue deferred on the invoice (6.4a's guard counts its live schedules).
    deferredSchedule: { count: jest.fn().mockResolvedValue(0) },
  };
}
const run = (tx: ReturnType<typeof mockTx>, amount?: number) =>
  applyCreditToInvoice(tx as unknown as Prisma.TransactionClient, { creditNoteId: 'cn', invoiceId: 'inv', userId: 'u', amount: amount === undefined ? undefined : D(amount) });

describe('applyCreditToInvoice (RET-05)', () => {
  it('applies the whole credit when the invoice balance covers it, guarding both rows', async () => {
    const tx = mockTx();
    expect((await run(tx)).toString()).toBe('118');
    const inv = tx.invoiceHeader.updateMany.mock.calls[0][0];
    expect(inv.where).toEqual({ id: 'inv', paidValue: D(100), creditedValue: D(0) });
    expect(inv.data).toMatchObject({ creditedValue: D(118), status: InvoiceStatus.PARTIALLY_PAID });
    const cn = tx.creditNote.updateMany.mock.calls[0][0];
    expect(cn.where).toEqual({ id: 'cn', appliedAmt: D(0) });
    expect(cn.data).toMatchObject({ appliedAmt: D(118), status: CreditNoteStatus.APPLIED });
  });

  it('caps at the open balance, marks the invoice PAID and leaves the rest of the credit unapplied', async () => {
    const tx = mockTx({ invoice: { paidValue: D(200) } });
    expect((await run(tx)).toString()).toBe('36');
    expect(tx.invoiceHeader.updateMany.mock.calls[0][0].data.status).toBe(InvoiceStatus.PAID);
    expect(tx.creditNote.updateMany.mock.calls[0][0].data).toMatchObject({ appliedAmt: D(36), status: CreditNoteStatus.ISSUED });
  });

  it('applies nothing to a settled invoice', async () => {
    const tx = mockTx({ invoice: { paidValue: D(236) } });
    expect((await run(tx)).toString()).toBe('0');
    expect(tx.invoiceHeader.updateMany).not.toHaveBeenCalled();
  });

  it('refuses more than the unapplied credit, another customer, a void invoice or a void note', async () => {
    await expect(run(mockTx({ note: { appliedAmt: D(100) } }), 50)).rejects.toBeInstanceOf(BadRequestException);
    await expect(run(mockTx({ invoice: { customerId: 'other' } }))).rejects.toBeInstanceOf(BadRequestException);
    await expect(run(mockTx({ invoice: { shopId: 'other' } }))).rejects.toBeInstanceOf(BadRequestException);
    await expect(run(mockTx({ invoice: { status: InvoiceStatus.VOID } }))).rejects.toBeInstanceOf(BadRequestException);
    await expect(run(mockTx({ note: { status: CreditNoteStatus.VOID } }))).rejects.toBeInstanceOf(BadRequestException);
  });

  it('throws 409 when the invoice or the note changed concurrently', async () => {
    await expect(run(mockTx({ invCount: 0 }))).rejects.toBeInstanceOf(ConflictException);
    await expect(run(mockTx({ cnCount: 0 }))).rejects.toBeInstanceOf(ConflictException);
  });
  it('reports a settled invoice to the caller, inside the transaction, and only then', async () => {
    const settledTx = mockTx({ invoice: { paidValue: D(200) } });
    const onSettled = jest.fn().mockResolvedValue(undefined);
    await applyCreditToInvoice(settledTx as unknown as Prisma.TransactionClient, { creditNoteId: 'cn', invoiceId: 'inv', userId: 'u' }, onSettled);
    expect(onSettled).toHaveBeenCalledWith(expect.objectContaining({ id: 'inv', customerId: 'c', shopId: 's' }));

    const partial = jest.fn();
    await applyCreditToInvoice(mockTx() as unknown as Prisma.TransactionClient, { creditNoteId: 'cn', invoiceId: 'inv', userId: 'u' }, partial);
    expect(partial).not.toHaveBeenCalled();

    const raced = jest.fn();
    await expect(
      applyCreditToInvoice(mockTx({ invoice: { paidValue: D(200) }, invCount: 0 }) as unknown as Prisma.TransactionClient, { creditNoteId: 'cn', invoiceId: 'inv', userId: 'u' }, raced),
    ).rejects.toBeInstanceOf(ConflictException);
    expect(raced).not.toHaveBeenCalled();
  });
});
