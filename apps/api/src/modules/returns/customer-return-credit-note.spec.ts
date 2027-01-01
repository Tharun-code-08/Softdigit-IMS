import { BadRequestException } from '@nestjs/common';
import { GstSupplyType, InvoiceStatus, Prisma, ReturnCondition, ReturnStatus, RoleName } from '@prisma/client';
import { billingPortStub } from '../../common/ledger-port/billing-port.testing';
import { ledgerPortStub } from '../../common/ledger-port/ledger-port.testing';
import type { RequestUser } from '../../common/types/request-user';
import { ReturnsService } from './returns.service';

const D = (v: string | number) => new Prisma.Decimal(v);
const user: RequestUser = { id: 'u1', email: 'u@example.com', role: RoleName.ADMIN, shopId: 'shop-1', companyId: 'co-1', tenantShopIds: ['shop-1'], permissions: [] };

/** The bill the return names, as the books read it: one line of one unit at 100 plus 18%. */
const bill = (over: object = {}) => ({
  id: 'inv-1', invoiceNumber: 'INV-1', invoiceDate: new Date('2026-12-01'), shopId: 'shop-1', customerId: 'cust-1', salesOrderId: 'so-1', deliveryNoteId: null,
  status: InvoiceStatus.PAID, pricesIncludeTax: false, supplyType: GstSupplyType.INTRA_STATE, totalValue: D(118), paidValue: D(118), openBalance: D(0), refusal: null, credited: [],
  lines: [{ lineNo: 1, productId: 'p1', isService: false, description: 'Widget', uom: 'NOS', quantity: D(1), netUnitPrice: D(100), cgstRate: D(9), sgstRate: D(9), igstRate: D(0), cessRate: D(0), cessPerUnit: D(0), cessAmount: D(0) }],
  ...over,
});

const returnRow = (over: object = {}) => ({
  id: 'ret-1', returnNumber: 'CRT-1', returnDate: new Date('2026-12-10'), shopId: 'shop-1', customerId: 'cust-1',
  invoiceId: 'inv-1', salesOrderId: 'so-1', status: ReturnStatus.DRAFT, totalValue: D(118),
  items: [{ id: 'line-1', productId: 'p1', quantity: D(1), unitPrice: D(100), billLineNo: 1, condition: ReturnCondition.SELLABLE, serialNumbers: [], taxableValue: D(100), cgstAmount: D(9), sgstAmount: D(9), igstAmount: D(0), cessAmount: D(0) }],
  ...over,
});

function setup(ret = returnRow(), options: { shipped?: number; bill?: ReturnType<typeof bill> } = {}) {
  const order: string[] = [];
  const tx = {
    customerReturn: { updateMany: jest.fn().mockResolvedValue({ count: 1 }), findUniqueOrThrow: jest.fn().mockResolvedValue({ ...ret, status: ReturnStatus.POSTED }) },
    stockSummary: { findUnique: jest.fn().mockResolvedValue({ avgCost: D(60) }) },
    shop: { findUnique: jest.fn().mockResolvedValue({ companyId: 'co-1' }) },
    // The books' category lookup: products answer with no category, so the stock lines stay unmapped.
    product: { findMany: jest.fn(async ({ where }: { where: { id: { in: string[] } } }) => where.id.in.map((id) => ({ id }))) },
    // The check made again before posting, and how much of the order had left the shop.
    customer: { findUnique: jest.fn().mockResolvedValue({ shopId: 'shop-1' }) },
    invoiceHeader: { count: jest.fn().mockResolvedValue(1) },
    customerReturnItem: { findMany: jest.fn().mockResolvedValue([]), count: jest.fn().mockResolvedValue(0), update: jest.fn() },
    salesOrderItem: { findMany: jest.fn().mockResolvedValue([{ productId: 'p1', shippedQty: D(options.shipped ?? 1), product: { description: 'Widget' } }]) },
  };
  const prisma = {
    customerReturn: { findUnique: jest.fn().mockResolvedValue(ret) },
    shop: { findUnique: jest.fn().mockResolvedValue({ costingMethod: 'AVERAGE' }) },
    $transaction: jest.fn(async (fn: (t: unknown) => unknown) => fn(tx)),
  } as any;
  const valuation = { postInflow: jest.fn(async () => (order.push('stock'), { movement: { value: D(60) } })) } as any;
  const numbers = { nextConfiguredNumber: jest.fn(async () => (order.push('number'), 'CN-1')) } as any;
  const audit = { logTenant: jest.fn() } as any;
  const ledger = ledgerPortStub();
  ledger.onCustomerReturnReceived.mockImplementation(async () => void order.push('stock-voucher'));
  const billing = billingPortStub();
  billing.issueCreditNoteForReturn.mockImplementation(async () => void order.push('credit-note'));
  billing.billForReturn.mockResolvedValue((options.bill ?? bill()) as never);
  const service = new ReturnsService(prisma, {} as any, valuation, numbers, audit, { get: jest.fn() } as any, {} as any, {} as any, {} as any, {} as any, ledger as never, billing as never);
  return { service, tx, billing, ledger, audit, order };
}

describe('posting a customer return', () => {
  it('hands the books what only the return knows, with the credit number it drew, once the stock is back', async () => {
    const { service, tx, billing, order } = setup();
    await service.postCustomerReturn(user, 'ret-1');
    expect(order).toEqual(['stock', 'stock-voucher', 'number', 'credit-note']);
    expect(billing.issueCreditNoteForReturn).toHaveBeenCalledTimes(1);
    expect(billing.issueCreditNoteForReturn.mock.calls[0][0]).toBe(tx);
    expect(billing.issueCreditNoteForReturn.mock.calls[0][1]).toStrictEqual({
      shopId: 'shop-1',
      userId: 'u1',
      customerId: 'cust-1',
      returnId: 'ret-1',
      returnNumber: 'CRT-1',
      returnDate: new Date('2026-12-10'),
      invoiceId: 'inv-1',
      salesOrderId: 'so-1',
      creditNumber: 'CN-1',
      amount: D(118),
      items: returnRow().items,
    });
  });

  it('credits goods that never left the shop without putting them into stock', async () => {
    const { service, tx, billing, order } = setup(returnRow(), { shipped: 0 });
    await service.postCustomerReturn(user, 'ret-1');
    expect(order).toEqual(['stock-voucher', 'number', 'credit-note']);
    expect(tx.customerReturnItem.update).toHaveBeenCalledWith({ where: { id: 'line-1' }, data: { stockedQuantity: D(0) } });
    expect(billing.issueCreditNoteForReturn).toHaveBeenCalledTimes(1);
  });

  it('credits a bill made without an order or a delivery note without moving stock', async () => {
    const { service, order } = setup(returnRow({ salesOrderId: null }), { bill: bill({ salesOrderId: null }) });
    await service.postCustomerReturn(user, 'ret-1');
    expect(order).toEqual(['stock-voucher', 'number', 'credit-note']);
  });

  it('refuses to post a draft whose goods were since returned', async () => {
    const { service, tx, billing } = setup();
    tx.customerReturnItem.findMany.mockResolvedValue([{ productId: 'p1', billLineNo: 1, quantity: D(1) }]);
    await expect(service.postCustomerReturn(user, 'ret-1')).rejects.toThrow('exceeds');
    expect(billing.issueCreditNoteForReturn).not.toHaveBeenCalled();
  });

  it('refuses to post a draft priced above a line its goods would come from', async () => {
    // A draft that names no line, over one unit billed at 100 and one at 50.
    const [dear] = bill().lines;
    const lines = [dear, { ...dear, lineNo: 2, netUnitPrice: D(50) }];
    const items = [{ id: 'line-1', productId: 'p1', quantity: D(2), unitPrice: D(100), billLineNo: null, condition: ReturnCondition.SELLABLE, serialNumbers: [] }];
    const { service, billing } = setup(returnRow({ salesOrderId: null, items }), { bill: bill({ salesOrderId: null, lines }) });
    await expect(service.postCustomerReturn(user, 'ret-1')).rejects.toThrow('cannot exceed');
    expect(billing.issueCreditNoteForReturn).not.toHaveBeenCalled();
  });

  // A thousand units at 1 each, then a note of 4: 996 is left, 0.996 a unit.
  it.each<[number, boolean]>([
    [1000, false],
    [996, true],
  ])('posts a draft worth %i only while that much is left of the bill', async (value, posts) => {
    const [one] = bill().lines;
    const noted = bill({ lines: [{ ...one, quantity: D(1000), netUnitPrice: D(1) }], credited: [{ productId: 'p1', description: 'Widget', value: D(4), cessAmount: D(0) }] });
    const items = [{ ...returnRow().items[0], quantity: D(1000), unitPrice: D(1), taxableValue: D(value) }];
    const { service, billing } = setup(returnRow({ salesOrderId: null, items }), { bill: { ...noted, salesOrderId: null } as never });
    const posting = service.postCustomerReturn(user, 'ret-1');
    if (posts) await posting;
    else await expect(posting).rejects.toThrow('more than is still left');
    expect(billing.issueCreditNoteForReturn).toHaveBeenCalledTimes(posts ? 1 : 0);
  });

  it('does not let a line priced low in a draft hide one that is now over what is left of it', async () => {
    const [one] = bill().lines;
    const lines = [{ ...one, quantity: D(1000), netUnitPrice: D(1) }, { ...one, lineNo: 2, productId: 'p2', description: 'Gadget', netUnitPrice: D(1000) }];
    const noted = bill({ salesOrderId: null, lines, credited: [{ productId: 'p1', description: 'Widget', value: D(4), cessAmount: D(0) }] });
    const [row] = returnRow().items;
    const items = [
      { ...row, quantity: D(1000), unitPrice: D(1), taxableValue: D(1000) },
      { ...row, id: 'line-2', productId: 'p2', billLineNo: 2, unitPrice: D(900), taxableValue: D(900) },
    ];
    const { service, billing } = setup(returnRow({ salesOrderId: null, items }), { bill: noted as never });
    await expect(service.postCustomerReturn(user, 'ret-1')).rejects.toThrow('more than is still left');
    expect(billing.issueCreditNoteForReturn).not.toHaveBeenCalled();
  });

  // Four units at 100 and a note of 1.50: 99.625 a unit, saved as 99.63 by each of four drafts.
  it('posts the last of several drafts though each before it was rounded up', async () => {
    const [one] = bill().lines;
    const noted = bill({ salesOrderId: null, lines: [{ ...one, quantity: D(4) }], credited: [{ productId: 'p1', description: 'Widget', value: D(1.5), cessAmount: D(0) }] });
    const items = [{ ...returnRow().items[0], unitPrice: D('99.63'), taxableValue: D('99.63') }];
    const { service, tx, billing } = setup(returnRow({ salesOrderId: null, items }), { bill: noted as never });
    const posted = { productId: 'p1', billLineNo: 1, quantity: D(1), taxableValue: D('99.63'), lineValue: D('117.56'), cessAmount: D(0), header: { status: ReturnStatus.POSTED } };
    tx.customerReturnItem.findMany.mockResolvedValue([posted, posted, posted]);
    await service.postCustomerReturn(user, 'ret-1');
    expect(billing.issueCreditNoteForReturn).toHaveBeenCalledTimes(1);
  });

  it('does not save the return when the books refuse its credit note', async () => {
    const { service, billing, audit } = setup();
    billing.issueCreditNoteForReturn.mockRejectedValue(new BadRequestException('A return cannot be applied to invoice INV-9: ...'));
    await expect(service.postCustomerReturn(user, 'ret-1')).rejects.toThrow('A return cannot be applied');
    expect(audit.logTenant).not.toHaveBeenCalled();
  });

  it('applies a credit note to an invoice through the books, with the amount rounded', async () => {
    const { service, tx, billing } = setup();
    (service as any).prisma.creditNote = { findUnique: jest.fn().mockResolvedValue({ id: 'cn-1', shopId: 'shop-1' }) };
    Object.assign(tx, {
      creditNote: { findUniqueOrThrow: jest.fn().mockResolvedValue({ id: 'cn-1' }) },
      invoiceHeader: { findUniqueOrThrow: jest.fn().mockResolvedValue({ id: 'inv-2', invoiceNumber: 'INV-2', status: 'PAID', totalValue: D(118), paidValue: D(0), creditedValue: D(50.005) }) },
    });
    billing.applyCreditNoteToInvoice.mockResolvedValue(D(50));
    const result = await service.applyCreditNote(user, 'cn-1', { invoiceId: 'inv-2', amount: 50.004 } as any);
    expect(billing.applyCreditNoteToInvoice).toHaveBeenCalledWith(tx, { creditNoteId: 'cn-1', invoiceId: 'inv-2', userId: 'u1', amount: D('50') });
    expect(result.applied).toBe('50');
  });

  it('refuses to apply a credit note that has nothing to settle', async () => {
    const { service, billing } = setup();
    (service as any).prisma.creditNote = { findUnique: jest.fn().mockResolvedValue({ id: 'cn-1', shopId: 'shop-1' }) };
    billing.applyCreditNoteToInvoice.mockResolvedValue(D(0));
    await expect(service.applyCreditNote(user, 'cn-1', { invoiceId: 'inv-2' } as any)).rejects.toThrow('The invoice has no open balance to settle');
  });
});
