import { ForbiddenException } from '@nestjs/common';
import { Prisma, RoleName } from '@prisma/client';
import type { RequestUser } from '../../common/types/request-user';
import { PosDaySummaryService } from '../pos/pos-day-summary.service';
import { PosShiftsService } from '../pos/pos-shifts.service';
import { ReportsService } from '../reports/reports.service';
import { StoreClosingService } from './store-closing.service';
import { readsTillTotals, shiftWithoutTotals, shopsReadingTillTotals } from './till-totals-access';

/**
 * ASVS V8.2.1: till and cash-count totals are customer payments added up, so they need customer_payment:read.
 * SALES (and EMPLOYEE, VIEWER and WAREHOUSE_STAFF) still see shifts and store days, without the money.
 */
describe('till totals need customer_payment:read', () => {
  const base = { id: 'u1', companyId: 'co', shopId: 's1', tenantShopIds: ['s1'], accessibleShopIds: ['s1'] };
  const sales = { ...base, role: RoleName.SALES, permissions: ['shop:read', 'report:view'] } as unknown as RequestUser;
  const owner = { ...base, role: RoleName.SALES, permissions: ['shop:read', 'report:view', 'customer_payment:read'] } as unknown as RequestUser;
  const money = { paymentTotals: { CASH: '50.00' }, cashSales: new Prisma.Decimal(50), expectedCash: new Prisma.Decimal(150), actualCash: new Prisma.Decimal(140), variance: new Prisma.Decimal(-10), varianceReason: 'short by 10' };
  const MONEY_KEYS = Object.keys(money);

  describe('helpers', () => {
    it('reads totals only with the permission, and not in a shop whose role-in-shop leaves it out', () => {
      expect(readsTillTotals(owner, 's1')).toBe(true);
      expect(readsTillTotals(sales, 's1')).toBe(false);
      const narrowed = { ...owner, shopPermissions: { s2: ['shop:read'] } } as unknown as RequestUser;
      expect(shopsReadingTillTotals(narrowed, ['s1', 's2'])).toEqual(['s1']);
      expect(shopsReadingTillTotals(sales, ['s1', 's2'])).toEqual([]);
    });

    it("keeps a shift's float and sales, drops its money", () => {
      const shift = shiftWithoutTotals({ id: 'sh1', openingCash: 100, salesCount: 2, salesTotal: 80, ...money });
      expect(shift).toEqual({ id: 'sh1', openingCash: 100, salesCount: 2, salesTotal: 80 });
    });
  });

  describe('POS shifts', () => {
    const closedShift = { id: 'sh1', companyId: 'co', shopId: 's1', status: 'CLOSED', openingCash: new Prisma.Decimal(100), openedById: 'u1', closedById: null, posProfile: null, ...money };
    const prisma = () => ({ posShift: { findMany: jest.fn().mockResolvedValue([closedShift]) }, user: { findMany: jest.fn().mockResolvedValue([]) } });

    it('lists shifts without money for SALES', async () => {
      const service = new PosShiftsService(prisma() as never, {} as never, {} as never);
      const [shift] = await service.list(sales, { shopId: 's1' });
      for (const key of MONEY_KEYS) expect(shift).not.toHaveProperty(key);
      expect(shift).toMatchObject({ id: 'sh1', openingCash: closedShift.openingCash });
    });

    it('lists them with money for a role holding customer_payment:read', async () => {
      const service = new PosShiftsService(prisma() as never, {} as never, {} as never);
      const [shift] = await service.list(owner, { shopId: 's1' });
      expect(shift).toMatchObject({ expectedCash: money.expectedCash, variance: money.variance });
    });

    it('does not tell a blind count by how much it is out', async () => {
      const open = { ...closedShift, status: 'OPEN' };
      const tx = {
        posShift: { findUniqueOrThrow: jest.fn().mockResolvedValue(open) },
        invoiceHeader: { aggregate: jest.fn().mockResolvedValue({ _count: { _all: 1 }, _sum: { totalValue: 50 } }) },
        paymentReceipt: { findMany: jest.fn().mockResolvedValue([{ method: 'CASH', amount: 50 }]) },
        modeOfPayment: { findMany: jest.fn().mockResolvedValue([]) },
      };
      const db = { posShift: { findFirst: jest.fn().mockResolvedValue(open) }, $transaction: jest.fn((fn: (t: typeof tx) => unknown) => fn(tx)) };
      const service = new PosShiftsService(db as never, {} as never, {} as never);
      await expect(service.close(sales, 'sh1', { actualCash: 1 } as never)).rejects.toThrow('does not match what the till should hold');
      await expect(service.close(owner, 'sh1', { actualCash: 1 } as never)).rejects.toThrow('short by 149.00');
    });
  });

  describe('store closings', () => {
    const session = { id: 'c1', companyId: 'co', shopId: 's1', closingDate: new Date('2026-12-04'), status: 'PENDING_APPROVAL', openingCash: new Prisma.Decimal(100), cashRefunds: 0, cashExpenses: 0, cashDeposits: 0, cashWithdrawals: 0, ...money };
    const prisma = () => ({
      storeClosingSession: { findMany: jest.fn().mockResolvedValue([session]) },
      posShift: { findMany: jest.fn().mockResolvedValue([{ id: 'sh1', businessDate: session.closingDate, status: 'CLOSED', openingCash: 100, ...money }]) },
    });

    it('lists store days without money, and their shifts without money, for SALES', async () => {
      const service = new StoreClosingService(prisma() as never, {} as never, {} as never);
      const [day] = await service.list(sales);
      for (const key of [...MONEY_KEYS, 'openingCash', 'cashRefunds', 'cashExpenses', 'cashDeposits', 'cashWithdrawals']) expect(day).not.toHaveProperty(key);
      expect(day).toMatchObject({ id: 'c1', status: 'PENDING_APPROVAL' });
      for (const key of MONEY_KEYS) expect(day.shifts[0]).not.toHaveProperty(key);
    });

    it('lists them with money for a role holding customer_payment:read', async () => {
      const service = new StoreClosingService(prisma() as never, {} as never, {} as never);
      const [day] = await service.list(owner);
      expect(day).toMatchObject({ expectedCash: money.expectedCash, actualCash: money.actualCash });
      expect(day.shifts[0]).toMatchObject({ expectedCash: money.expectedCash });
    });
  });

  describe('POS day summary', () => {
    it('leaves out the takings and the store day money for SALES; sales stay', async () => {
      const prisma = {
        shop: { findUniqueOrThrow: jest.fn().mockResolvedValue({ id: 's1', shopName: 'Main' }) },
        invoiceHeader: { aggregate: jest.fn().mockResolvedValue({ _count: { _all: 3 }, _sum: { totalValue: 300, taxAmount: 30 } }) },
        creditNote: { aggregate: jest.fn().mockResolvedValue({ _count: { _all: 0 }, _sum: { amount: null } }) },
        storeClosingSession: { findUnique: jest.fn().mockResolvedValue({ id: 'c1', status: 'DRAFT', openingCash: 100, ...money }) },
        paymentReceipt: { findMany: jest.fn().mockResolvedValue([]) },
      };
      const gst = { gstr1: jest.fn().mockResolvedValue({ gstin: null, summary: [], b2cs: [], warnings: [] }) };
      const shifts = { list: jest.fn().mockResolvedValue([]) };
      const service = new PosDaySummaryService(prisma as never, gst as never, shifts as never);
      const summary = await service.summary(sales, { shopId: 's1', date: '2026-12-04' });
      expect(summary.takings).toBeNull();
      expect(prisma.paymentReceipt.findMany).not.toHaveBeenCalled();
      expect(summary.closing).toEqual({ id: 'c1', status: 'DRAFT' });
      expect(summary.sales).toMatchObject({ invoices: 3 });
      expect(shifts.list).toHaveBeenCalledWith(sales, expect.anything());
    });
  });

  describe('reports', () => {
    const subscription = { assertFeature: jest.fn() };
    const sqlText = (call: unknown[]) => (call[0] as Prisma.Sql).sql;
    const sqlValues = (call: unknown[]) => (call[0] as Prisma.Sql).values;

    it('refuses cash closing history without customer_payment:read, before reading', async () => {
      const prisma = { storeClosingSession: { findMany: jest.fn().mockResolvedValue([]) } };
      const service = new ReportsService(prisma as never, subscription as never, {} as never);
      await expect(service.closingHistory(sales, {})).rejects.toBeInstanceOf(ForbiddenException);
      expect(prisma.storeClosingSession.findMany).not.toHaveBeenCalled();
      await service.closingHistory(owner, {});
      expect(prisma.storeClosingSession.findMany).toHaveBeenCalledWith(expect.objectContaining({ where: expect.objectContaining({ shopId: { in: ['s1'] } }) }));
    });

    it('daily sales leaves money received by method null for SALES, and reads it for others', async () => {
      const prisma = { $queryRaw: jest.fn().mockResolvedValue([]) };
      const service = new ReportsService(prisma as never, subscription as never, {} as never);
      await service.dailySales(sales, {});
      const [blind] = prisma.$queryRaw.mock.calls;
      expect(sqlText(blind)).toContain('CASE WHEN k.shop_id = ANY(ARRAY[]::uuid[])');
      expect(sqlText(blind)).toContain('WHERE p.shop_id=ANY(ARRAY[]::uuid[])');
      await service.dailySales(owner, {});
      const seeing = prisma.$queryRaw.mock.calls[1];
      expect(sqlText(seeing)).not.toContain('ARRAY[]::uuid[]');
      expect(sqlValues(seeing)).toContain('s1');
    });
  });
});
