import { BadRequestException, type HttpException } from '@nestjs/common';
import { GstSupplyType, Prisma, RoleName, SalesOrderStatus } from '@prisma/client';
import type { RequestUser } from '../../common/types/request-user';
import { pricingOff } from '../pricing/line-pricing.testing';
import { SalesOrdersService } from './sales-orders.service';

const D = (value: Prisma.Decimal.Value) => new Prisma.Decimal(value);
const user = { id: 'u1', role: RoleName.ADMIN, shopId: null, companyId: 'co-1', tenantShopIds: ['s1'], permissions: [] } as unknown as RequestUser;
const OPENED = '2027-01-01T10:00:00.123Z';

/** A shop in Tamil Nadu (33), customers there and in Karnataka (29), and a product at 18%. */
function setup(status: SalesOrderStatus = SalesOrderStatus.DRAFT, claimed = 1) {
  const order = {
    id: 'so-1',
    soNumber: 'SO-1',
    shopId: 's1',
    customerId: 'near',
    status,
    updatedAt: new Date(OPENED),
    orderDate: new Date('2027-01-01'),
    expectedDate: new Date('2027-01-10'),
    remarks: 'Call first',
    pricesIncludeTax: false,
    gstSupplyType: GstSupplyType.INTRA_STATE,
    placeOfSupply: '33',
    items: [
      {
        id: 'l1', productId: 'p1', quantity: D(2), uom: 'PCS', unitPrice: D(100), discountAmount: D(0), taxRate: D('0.18'), cgstRate: D(9), sgstRate: D(9), igstRate: D(0),
        cessRate: D(0), cessPerUnit: D(0), isFree: false, entryUom: null, entryFactor: null, entryQuantity: null, entryRate: null, suggestedRate: null, priceListId: null, pricingRuleIds: [], rateManual: false,
      },
    ],
  };
  const customers: Record<string, object> = { near: { shopId: 's1', taxId: '33AAACH7409R1Z8', state: null }, far: { shopId: 's1', taxId: '29AAACH7409R1Z8', state: null }, other: { shopId: 's2', taxId: null, state: null } };
  const steps: string[] = [];
  const tx = {
    salesOrderHeader: {
      updateMany: jest.fn(async (_args: { where: Record<string, unknown> }) => (steps.push('claim'), { count: claimed })),
      update: jest.fn(async ({ data }: { data: Record<string, unknown> }) => (steps.push('save'), { ...order, ...data })),
    },
    salesOrderItem: { deleteMany: jest.fn(async () => (steps.push('lines'), { count: 1 })) },
  };
  const prisma = {
    $transaction: jest.fn(async (work: (db: typeof tx) => Promise<unknown>) => work(tx)),
    salesOrderHeader: { findUnique: jest.fn().mockResolvedValue(order) },
    shop: { findUnique: jest.fn().mockResolvedValue({ taxId: '33AAACH7409R1Z5', gstRegistration: null }) },
    customer: { findUnique: jest.fn(async ({ where }: { where: { id: string } }) => customers[where.id] ?? null) },
    product: { findMany: jest.fn().mockResolvedValue([{ id: 'p1', uom: 'PCS', units: [], hsnCode: null, gstRate: D(18), productCode: 'P-1', description: 'Fan' }]) },
    hsnCode: { findMany: jest.fn().mockResolvedValue([]) },
  };
  const none = {} as never;
  const audit = { logTenant: jest.fn() };
  const service = new SalesOrdersService(
    prisma as never, none, none, audit as never, none, { assertFeatureForShop: jest.fn() } as never, none, none, none, pricingOff, none, none,
  );
  return { service, prisma, tx, steps, saved: () => tx.salesOrderHeader.update.mock.calls[0][0].data as Record<string, any> };
}

const codeOf = async (work: Promise<unknown>) => {
  const error = await work.then(() => null, (e: HttpException) => e);
  return error && { status: error.getStatus(), code: (error.getResponse() as { code?: string }).code };
};

describe('changing a draft order', () => {
  it("gives a line sent without GST its product's rate, as a new order does", async () => {
    const { service, saved } = setup();
    await service.update(user, 'so-1', { items: [{ productId: 'p1', quantity: 3, unitPrice: 100 }] } as never);
    const data = saved();
    expect([data.totalCgst, data.totalSgst, data.totalIgst, data.totalValue].map(String)).toEqual(['27', '27', '0', '354']);
  });

  it('takes the order first, and only as the form was opened with it', async () => {
    const { service, tx, steps } = setup();
    await service.update(user, 'so-1', { remarks: 'Ring twice' }, OPENED);
    expect(steps).toEqual(['claim', 'lines', 'save']);
    expect(tx.salesOrderHeader.updateMany.mock.calls[0][0].where).toEqual({
      id: 'so-1',
      status: SalesOrderStatus.DRAFT,
      updatedAt: { gte: new Date(OPENED), lt: new Date('2027-01-01T10:00:00.124Z') },
    });
  });

  it('leaves the lines alone when the order was confirmed or changed meanwhile', async () => {
    const late = setup(SalesOrderStatus.DRAFT, 0);
    expect(await codeOf(late.service.update(user, 'so-1', { remarks: 'x' }))).toEqual({ status: 409, code: 'RECORD_CHANGED' });
    expect(late.steps).toEqual(['claim']);

    // Found out before the transaction: with the time of the form the answer is the same, without it the plain refusal.
    const confirmed = setup(SalesOrderStatus.CONFIRMED);
    expect(await codeOf(confirmed.service.update(user, 'so-1', { remarks: 'x' }, '2027-01-01T09:00:00.000Z'))).toEqual({ status: 409, code: 'RECORD_CHANGED' });
    await expect(confirmed.service.update(user, 'so-1', { remarks: 'x' })).rejects.toBeInstanceOf(BadRequestException);
    expect(confirmed.prisma.$transaction).not.toHaveBeenCalled();
  });

  it('supplies another customer where they are, with the GST of the kept lines on that side', async () => {
    const { service, saved } = setup();
    await service.update(user, 'so-1', { customerId: 'far' });
    const data = saved();
    expect(data).toMatchObject({ customerId: 'far', placeOfSupply: '29', gstSupplyType: GstSupplyType.INTER_STATE });
    expect([data.totalCgst, data.totalSgst, data.totalIgst, data.totalValue].map(String)).toEqual(['0', '0', '36', '236']);
    expect(data.items.create[0].igstRate.toString()).toBe('18');
  });

  it('keeps a place of supply that is named with the new customer', async () => {
    const { service, saved } = setup();
    await service.update(user, 'so-1', { customerId: 'far', placeOfSupply: '33' });
    expect(saved()).toMatchObject({ placeOfSupply: '33', gstSupplyType: GstSupplyType.INTRA_STATE });
    await expect(setup().service.update(user, 'so-1', { customerId: 'other' })).rejects.toThrow('Customer must belong to the selected shop');
  });

  it('clears the delivery date with null and keeps it when it is not sent', async () => {
    const cleared = setup();
    await cleared.service.update(user, 'so-1', { expectedDate: null });
    expect(cleared.saved().expectedDate).toBeNull();
    const kept = setup();
    await kept.service.update(user, 'so-1', { remarks: 'x' });
    expect(kept.saved().expectedDate).toEqual(new Date('2027-01-10'));
  });

  it('previews what would be saved and writes nothing', async () => {
    const { service, prisma } = setup();
    const preview = await service.previewUpdate(user, 'so-1', { items: [{ productId: 'p1', quantity: 3, unitPrice: 100 }] } as never);
    expect(preview).toMatchObject({ shopId: 's1', pricesIncludeTax: false, lines: [{ lineNo: 1, productCode: 'P-1', gstRate: 18 }] });
    expect(String(preview.totals.totalValue)).toBe('354');
    expect(prisma.$transaction).not.toHaveBeenCalled();
    await expect(setup(SalesOrderStatus.CONFIRMED).service.previewUpdate(user, 'so-1', {})).rejects.toBeInstanceOf(BadRequestException);
  });
});
