import { ForbiddenException } from '@nestjs/common';
import { Prisma, RoleName } from '@prisma/client';
import type { RequestUser } from '../../common/types/request-user';
import { PosSalesService } from './pos-sales.service';

const seller = { id: 'u1', role: RoleName.SALES, companyId: 'co-1', shopId: 's1', accessibleShopIds: ['s1'], tenantShopIds: ['s1', 's2'], permissions: ['shop:write'] } as unknown as RequestUser;

function setup(rows: unknown[] = []) {
  const prisma = {
    invoiceHeader: { findMany: jest.fn().mockResolvedValue(rows) },
    shop: { findUnique: jest.fn().mockResolvedValue({ company: { regionalSettings: { timeZone: 'Asia/Kolkata' } } }) },
  };
  return { prisma, service: new PosSalesService(prisma as never), asked: () => prisma.invoiceHeader.findMany.mock.calls[0][0] };
}

const sale = (id: string, more: object = {}) => ({
  id,
  invoiceNumber: `INV-${id}`,
  createdAt: new Date('2027-01-01T06:00:00Z'),
  totalValue: new Prisma.Decimal(118),
  creditedValue: new Prisma.Decimal(0),
  status: 'PAID',
  walkInName: null,
  customer: { customerName: 'Walk-in customer' },
  payments: [{ method: 'CASH' }],
  posShift: null,
  ...more,
});

describe('till bills of a day', () => {
  it("lists the shop's own till bills of the day, with the buyer, how it was paid and the till", async () => {
    const { service, asked } = setup([
      sale('2', { walkInName: 'Ravi', payments: [{ method: 'UPI' }, { method: 'CASH' }, { method: 'UPI' }], posShift: { posProfile: { id: 't1', name: 'Front' } } }),
      sale('1', { payments: [] }),
    ]);
    const { data, meta } = await service.list(seller, { date: '2027-01-01' });
    expect(asked().where).toEqual({ shopId: 's1', fromTill: true, invoiceDate: new Date('2027-01-01') });
    expect(data).toEqual([
      { id: '2', invoiceNumber: 'INV-2', createdAt: expect.any(Date), totalValue: new Prisma.Decimal(118), creditedValue: new Prisma.Decimal(0), status: 'PAID', buyer: 'Ravi', methods: ['UPI', 'CASH'], till: { id: 't1', name: 'Front' } },
      expect.objectContaining({ id: '1', buyer: 'Walk-in customer', methods: [], till: null }),
    ]);
    expect(meta).toEqual({ nextCursor: null, limit: 20, hasMore: false, date: '2027-01-01' });
    // Money that was taken back does not count as paid that way.
    expect(asked().select.payments.where).toEqual({ reversedAt: null });
  });

  it('pages, and keeps sales that name no till in the list of one till', async () => {
    const { service, asked } = setup([sale('3'), sale('2')]);
    const { data, meta } = await service.list(seller, { date: '2027-01-01', posProfileId: 't1', take: 1, cursor: '4' });
    expect(asked()).toMatchObject({ take: 2, skip: 1, cursor: { id: '4' }, where: { OR: [{ posShift: { posProfileId: 't1' } }, { posShiftId: null }] } });
    expect(data.map((row) => row.id)).toEqual(['3']);
    expect(meta).toMatchObject({ nextCursor: '3', hasMore: true });
  });

  it("shows today in the shop's calendar by itself, and no shop the person may not act in", async () => {
    jest.useFakeTimers({ now: new Date('2026-12-31T20:00:00Z') });
    try {
      const { service, prisma } = setup();
      expect((await service.list(seller, {})).meta.date).toBe('2027-01-01');
      await expect(service.list(seller, { shopId: 's2' })).rejects.toBeInstanceOf(ForbiddenException);
      expect(prisma.invoiceHeader.findMany).toHaveBeenCalledTimes(1);
    } finally {
      jest.useRealTimers();
    }
  });
});
