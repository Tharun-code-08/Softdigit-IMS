import { ForbiddenException } from '@nestjs/common';
import { RoleName } from '@prisma/client';
import type { RequestUser } from '../../common/types/request-user';
import { CompaniesService } from './companies.service';

const user: RequestUser = { id: 'u1', email: 'a@b.c', role: RoleName.ADMIN, shopId: null, companyId: 'co-1', tenantShopIds: ['s1'], permissions: [] };

/** Every column of `companies` as Prisma returns it when a query names no `select`. */
const WHOLE_ROW: Record<string, unknown> = {
  id: 'co-1',
  companyCode: 'ACME',
  companyName: 'Acme Traders',
  address: '1 Main Road',
  brandingProfileId: null,
  isActive: true,
  subscriptionPlan: 'PRO',
  billingCycle: 'MONTHLY',
  subscriptionStatus: 'ACTIVE',
  trialStartsAt: null,
  trialEndsAt: null,
  subscriptionEndsAt: new Date('2027-01-01'),
  platformMarketingOptOut: false,
  razorpaySubscriptionId: 'sub_razorpay_value',
  paidActivatedAt: new Date('2026-12-01'),
  suspendedAt: null,
  suspendedReason: 'staff-only reason',
  suspendedById: 'staff-user-id',
  complimentary: true,
  createdAt: new Date('2026-01-01'),
  updatedAt: new Date('2026-12-01'),
  createdById: 'creator-id',
  updatedById: 'updater-id',
};

/** The columns a tenant's users may be sent. A column added to `companies` later stays out until it is added here on purpose. */
const TENANT_FIELDS = ['address', 'brandingProfileId', 'companyCode', 'companyName', 'createdAt', 'id', 'isActive', 'subscriptionPlan', 'subscriptionStatus', 'updatedAt'];
const WITHHELD_VALUES = ['sub_razorpay_value', 'staff-only reason', 'staff-user-id', 'creator-id', 'updater-id'];

/** What the database does with `select`: only the named columns come back, and the whole row when there is none. */
const answer = (args: { select?: Record<string, boolean> }) =>
  args.select ? Object.fromEntries(Object.entries(WHOLE_ROW).filter(([name]) => args.select?.[name])) : { ...WHOLE_ROW };

function make(shops = 0) {
  const company = {
    findMany: jest.fn(async (args: any) => [answer(args)]),
    findUnique: jest.fn(async (args: any) => answer(args)),
    update: jest.fn(async (args: any) => answer(args)),
  };
  const branding = { bumpBrandingVersionForCompany: jest.fn().mockResolvedValue(undefined) };
  const prisma = { company, shop: { count: jest.fn().mockResolvedValue(shops) } };
  const service = new CompaniesService(prisma as any, branding as any, {} as any);
  return { service, company, branding, prisma };
}

/**
 * What the company routes return goes to the tenant's users as it is. The companies row also holds the trial and
 * billing columns, the payment subscription id and the columns Softdigit's staff set (suspension, a plan granted
 * without payment), so no company query may send the whole row back.
 */
describe('CompaniesService and the company row', () => {
  it('lists, reads, changes and deactivates a company with the same ten fields and no others', async () => {
    const { service } = make();
    const [listed] = await service.list(user);
    const answers = {
      list: listed,
      get: await service.get(user, 'co-1'),
      update: await service.update(user, 'co-1', { address: '2 Side Street' } as any),
      remove: await service.remove(user, 'co-1'),
    };

    for (const [route, body] of Object.entries(answers)) {
      expect({ route, fields: Object.keys(body).sort() }).toEqual({ route, fields: TENANT_FIELDS });
    }
    const text = JSON.stringify(answers);
    expect(WITHHELD_VALUES.filter((value) => text.includes(value))).toEqual([]);
  });

  it('still stamps who changed or deactivated the company, though the answer no longer names that column', async () => {
    const { service, company } = make();
    await service.update(user, 'co-1', { companyName: 'Acme Traders' } as any);
    await service.remove(user, 'co-1');

    const writes = company.update.mock.calls.map(([args]) => args.data);
    expect(writes).toEqual([
      expect.objectContaining({ companyName: 'Acme Traders', updatedById: 'u1' }),
      { isActive: false, updatedById: 'u1' },
    ]);
  });

  it('still bumps the branding version when the name or the address changes, and only then', async () => {
    const { service, branding } = make();
    await service.update(user, 'co-1', { companyName: 'Acme Traders', address: '1 Main Road' } as any);
    expect(branding.bumpBrandingVersionForCompany).not.toHaveBeenCalled();

    await service.update(user, 'co-1', { companyName: 'Acme Trading Co' } as any);
    await service.update(user, 'co-1', { address: '2 Side Street' } as any);
    expect(branding.bumpBrandingVersionForCompany).toHaveBeenCalledTimes(2);
  });

  it('keeps a company outside the signed-in organisation from being read, changed or deactivated', async () => {
    const { service, company } = make();
    const other = { ...user, companyId: 'co-2' };
    await expect(service.get(other, 'co-1')).rejects.toBeInstanceOf(ForbiddenException);
    await expect(service.update(other, 'co-1', { companyName: 'Mine now' } as any)).rejects.toBeInstanceOf(ForbiddenException);
    await expect(service.remove(other, 'co-1')).rejects.toBeInstanceOf(ForbiddenException);
    expect(company.update).not.toHaveBeenCalled();
  });

  it('will not deactivate a company while plants are linked to it', async () => {
    const { service, company } = make(2);
    await expect(service.remove(user, 'co-1')).rejects.toThrow(/plants are still linked/);
    expect(company.update).not.toHaveBeenCalled();
  });
});
