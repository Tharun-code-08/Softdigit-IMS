import { BadRequestException, type HttpException } from '@nestjs/common';
import { Prisma, SalesQuotationStatus } from '@prisma/client';
import { pricingOff } from '../pricing/line-pricing.testing';
import { SalesQuotationsService } from './sales-quotations.service';

const D = (value: Prisma.Decimal.Value) => new Prisma.Decimal(value);
const user = { id: 'u1', role: 'ADMIN', companyId: 'co-1', shopId: null, tenantShopIds: ['s1'] } as never;
const OPENED = '2027-01-01T10:00:00.123Z';

function setup(status: SalesQuotationStatus = SalesQuotationStatus.DRAFT, claimed = 1) {
  const quotation = {
    id: 'q-1',
    quoteNumber: 'QT-1',
    shopId: 's1',
    customerId: 'c1',
    status,
    updatedAt: new Date(OPENED),
    quoteDate: new Date('2027-01-01'),
    validUntil: new Date('2027-01-31'),
    remarks: null,
    totalValue: D(200),
    items: [{ productId: 'p1', quantity: D(2), uom: 'PCS', unitPrice: D(100), lineValue: D(200), entryFactor: null, entryQuantity: null, entryRate: null, suggestedRate: null, priceListId: null, pricingRuleIds: [], rateManual: false, isFree: false }],
  };
  const steps: string[] = [];
  const tx = {
    salesQuotationHeader: {
      updateMany: jest.fn(async (_args: { where: unknown }) => (steps.push('claim'), { count: claimed })),
      update: jest.fn(async ({ data }: { data: Record<string, unknown> }) => (steps.push('save'), { ...quotation, ...data })),
    },
    salesQuotationItem: { deleteMany: jest.fn(async () => (steps.push('lines'), { count: 1 })) },
  };
  const prisma = {
    $transaction: jest.fn(async (work: (db: typeof tx) => Promise<unknown>) => work(tx)),
    product: { findMany: jest.fn().mockResolvedValue([{ id: 'p1', uom: 'PCS', units: [], productCode: 'P-1', description: 'Fan' }]) },
  };
  const audit = { logTenant: jest.fn() };
  const none = {} as never;
  const service = new SalesQuotationsService(prisma as never, none, none, none, none, none, none, pricingOff, none, audit as never);
  jest.spyOn(service, 'get').mockResolvedValue(quotation as never);
  return { service, prisma, tx, audit, steps };
}

const codeOf = async (work: Promise<unknown>) => {
  const error = await work.then(() => null, (e: HttpException) => e);
  return error && { status: error.getStatus(), code: (error.getResponse() as { code?: string }).code };
};
const items = [{ productId: 'p1', quantity: 2, unitPrice: 90 }];

describe('changing a quotation', () => {
  it('takes the quotation first, as the form was opened with it, and writes the change down', async () => {
    const { service, tx, audit, steps } = setup(SalesQuotationStatus.USER_REQUESTED);
    await service.update(user, 'q-1', { items }, OPENED);
    expect(steps).toEqual(['claim', 'lines', 'save']);
    expect(tx.salesQuotationHeader.updateMany.mock.calls[0][0].where).toEqual({
      id: 'q-1',
      status: { in: [SalesQuotationStatus.DRAFT, SalesQuotationStatus.USER_REQUESTED] },
      updatedAt: { gte: new Date(OPENED), lt: new Date('2027-01-01T10:00:00.124Z') },
    });
    expect(audit.logTenant).toHaveBeenCalledWith(
      user,
      expect.objectContaining({ action: 'UPDATE', entityType: 'SALES_QUOTATION', entityId: 'q-1', oldValues: expect.objectContaining({ totalValue: '200' }), newValues: expect.objectContaining({ totalValue: '180', itemCount: 1 }) }),
      tx,
    );
  });

  it('leaves the lines alone when it was answered or changed meanwhile', async () => {
    const late = setup(SalesQuotationStatus.DRAFT, 0);
    expect(await codeOf(late.service.update(user, 'q-1', { items }))).toEqual({ status: 409, code: 'RECORD_CHANGED' });
    expect(late.steps).toEqual(['claim']);
    expect(late.audit.logTenant).not.toHaveBeenCalled();

    const sent = setup(SalesQuotationStatus.SENT);
    expect(await codeOf(sent.service.update(user, 'q-1', { items }, '2027-01-01T09:00:00.000Z'))).toEqual({ status: 409, code: 'RECORD_CHANGED' });
    await expect(sent.service.update(user, 'q-1', { items })).rejects.toBeInstanceOf(BadRequestException);
    expect(sent.prisma.$transaction).not.toHaveBeenCalled();
  });

  it('keeps its lines when only something else is changed', async () => {
    const { service, steps } = setup();
    await service.update(user, 'q-1', { remarks: 'Net of freight' });
    expect(steps).toEqual(['claim', 'save']);
  });

  it('previews new lines, and the lines it has when none are sent', async () => {
    const { service, prisma } = setup();
    const changed = await service.previewUpdate(user, 'q-1', { items });
    expect(String(changed.totals.totalValue)).toBe('180');
    expect(changed.lines).toEqual([expect.objectContaining({ lineNo: 1, productCode: 'P-1' })]);
    expect(String((await service.previewUpdate(user, 'q-1', {})).totals.totalValue)).toBe('200');
    expect(prisma.$transaction).not.toHaveBeenCalled();
    await expect(setup(SalesQuotationStatus.SENT).service.previewUpdate(user, 'q-1', {})).rejects.toBeInstanceOf(BadRequestException);
  });
});
