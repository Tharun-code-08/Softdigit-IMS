import { ForbiddenException, NotFoundException } from '@nestjs/common';
import { Prisma, RoleName } from '@prisma/client';
import type { RequestUser } from '../types/request-user';
import { ApprovalService, participantWhere } from '../../modules/approvals/services/approval.service';
import { OpeningBalanceLedgerService } from '../../modules/opening-balances/opening-balance-ledger.service';
import { ShopsService } from '../../modules/shops/shops.service';

// B6.1a-3: the read paths a shop-scoped person could still use to see other shops' data.

const sales = (overrides: Partial<RequestUser> = {}): RequestUser => ({
  id: 'u1',
  email: 's@example.com',
  role: RoleName.SALES,
  shopId: 'a-1',
  companyId: 'A',
  tenantShopIds: ['a-1', 'a-2', 'a-3'],
  accessibleShopIds: ['a-1', 'a-2'],
  permissions: ['shop:read', 'company:read'],
  ...overrides,
});

describe('approvals for a shop-scoped person', () => {
  it('are the ones they requested or must decide; everyone else sees all', () => {
    expect(participantWhere('u1')).toEqual({ OR: [{ requestedBy: 'u1' }, { assignedTo: 'u1' }] });
    expect(participantWhere(undefined)).toEqual({});
  });

  it("can't open an approval they take no part in", async () => {
    const prisma = { approvalRequest: { findFirst: jest.fn().mockResolvedValue(null) } };
    const svc = new ApprovalService(prisma as never, {} as never, {} as never, {} as never);
    await expect(svc.getApproval('ap-1', 'A', 'u1')).rejects.toBeInstanceOf(NotFoundException);
    expect(prisma.approvalRequest.findFirst.mock.calls[0][0].where).toEqual({ id: 'ap-1', companyId: 'A', OR: [{ requestedBy: 'u1' }, { assignedTo: 'u1' }] });
  });

  it('counts only their own in the stats', async () => {
    const prisma = { approvalRequest: { count: jest.fn().mockResolvedValue(0) } };
    const svc = new ApprovalService(prisma as never, {} as never, {} as never, {} as never);
    // "All" is only what they take part in; the other boxes and the button count are theirs alone.
    await svc.getApprovalStats('A', 'u1', 'all', 'u1');
    for (const [args] of prisma.approvalRequest.count.mock.calls) expect(args.where.OR).toEqual([{ requestedBy: 'u1' }, { assignedTo: 'u1' }]);
    prisma.approvalRequest.count.mockClear();
    await svc.getPendingApprovalsCount('A', 'u1');
    expect(prisma.approvalRequest.count.mock.calls[0][0].where.assignedTo).toBe('u1');
  });
});

describe('opening balances for a shop-scoped person', () => {
  it('sum their shops only', async () => {
    const zero = { _sum: { debit: new Prisma.Decimal(0), credit: new Prisma.Decimal(0) } };
    const prisma = {
      openingBalanceLine: { groupBy: jest.fn().mockResolvedValue([]), aggregate: jest.fn().mockResolvedValue(zero) },
      openingBalanceJournal: { count: jest.fn().mockResolvedValue(0) },
    };
    await new OpeningBalanceLedgerService(prisma as never).summary('A', undefined, ['a-1', 'a-2']);
    expect(prisma.openingBalanceLine.groupBy.mock.calls[0][0].where).toEqual({ companyId: 'A', journal: { shopId: { in: ['a-1', 'a-2'] } } });
    expect(prisma.openingBalanceJournal.count.mock.calls[0][0].where).toEqual({ companyId: 'A', shopId: { in: ['a-1', 'a-2'] } });
  });
});

describe('shop details for a shop-scoped person', () => {
  const svc = (shop: unknown) => new ShopsService({ shop: { findUnique: jest.fn().mockResolvedValue(shop) } } as never, {} as never, {} as never, {} as never);

  it("refuses another shop's details", async () => {
    await expect(svc({ id: 'a-3', companyId: 'A' }).get(sales(), 'a-3')).rejects.toBeInstanceOf(ForbiddenException);
  });

  it('opens a shop they may act in', async () => {
    await expect(svc({ id: 'a-2', companyId: 'A', createdById: null }).get(sales(), 'a-2')).resolves.toMatchObject({ id: 'a-2' });
  });

  it('leaves company-wide roles on the company', async () => {
    await expect(svc({ id: 'a-3', companyId: 'A', createdById: null }).get(sales({ role: RoleName.ADMIN }), 'a-3')).resolves.toMatchObject({ id: 'a-3' });
  });
});
