import { MembershipStatus, RoleName } from '@prisma/client';
import { memberOf, paidMemberships } from './company-members';

const some = (where: ReturnType<typeof memberOf>) => (where.memberships as { some: Record<string, unknown> }).some;

describe('memberOf and staff logins', () => {
  it('leaves staff logins out, so nobody offers or counts them by accident', () => {
    expect(some(memberOf('co-1'))).toEqual({ companyId: 'co-1', status: MembershipStatus.ACTIVE, role: { name: { not: RoleName.STAFF } } });
  });

  it('includes them when asked', () => {
    expect(some(memberOf('co-1', { staff: 'include' }))).toEqual({ companyId: 'co-1', status: MembershipStatus.ACTIVE });
  });

  it('a list of roles decides alone', () => {
    expect(some(memberOf('co-1', { roles: [RoleName.STAFF, RoleName.OWNER] }))).toMatchObject({ role: { name: { in: [RoleName.STAFF, RoleName.OWNER] } } });
  });

  it('keeps the shop and status filters', () => {
    expect(some(memberOf('co-1', { shopIds: ['s1'], statuses: [MembershipStatus.SUSPENDED] }))).toMatchObject({
      defaultShopId: { in: ['s1'] }, status: { in: [MembershipStatus.SUSPENDED] }, role: { name: { not: RoleName.STAFF } },
    });
  });
});

describe('paidMemberships', () => {
  it('is the active members of the company without staff logins', () => {
    expect(paidMemberships('co-1')).toEqual({ companyId: 'co-1', status: MembershipStatus.ACTIVE, role: { name: { not: RoleName.STAFF } } });
  });
});
