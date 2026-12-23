import { ForbiddenException } from '@nestjs/common';
import { RoleName } from '@prisma/client';
import { SubscriptionService } from './subscription.service';

/** A Starter company (3 users) whose places are all taken. */
function build(count = 3) {
  const service = Object.create(SubscriptionService.prototype) as SubscriptionService;
  const tx = {
    company: { findUnique: jest.fn().mockResolvedValue({ id: 'co-1', subscriptionPlan: 'PRO' }) },
    platformSetting: { findUnique: jest.fn().mockResolvedValue(null) },
    systemSetting: { findUnique: jest.fn().mockResolvedValue(null) },
    companyPlanOverride: { findUnique: jest.fn().mockResolvedValue(null) },
    user: { count: jest.fn().mockResolvedValue(count) },
    $executeRaw: jest.fn(),
  };
  const active = jest.spyOn(service, 'assertActiveSubscription' as never).mockResolvedValue(undefined as never);
  return { service, tx: tx as never, count: tx.user.count, active };
}

describe('assertUserLimit and staff logins', () => {
  it('refuses another paid user when the plan is full', async () => {
    const { service, tx } = build();
    await expect(service.assertUserLimit('co-1', tx, RoleName.SALES)).rejects.toBeInstanceOf(ForbiddenException);
    await expect(service.assertUserLimit('co-1', tx)).rejects.toBeInstanceOf(ForbiddenException);
  });

  it('lets a staff login in without counting', async () => {
    const { service, tx, count } = build();
    await expect(service.assertUserLimit('co-1', tx, RoleName.STAFF)).resolves.toBeUndefined();
    expect(count).not.toHaveBeenCalled();
  });

  it('still needs an active subscription for a staff login', async () => {
    const { service, tx, active } = build();
    active.mockRejectedValue(new ForbiddenException('ended') as never);
    await expect(service.assertUserLimit('co-1', tx, RoleName.STAFF)).rejects.toBeInstanceOf(ForbiddenException);
  });

  it('does not count the staff logins a company already has', async () => {
    const { service, tx, count } = build(2);
    await service.assertUserLimit('co-1', tx, RoleName.SALES);
    expect(count.mock.calls[0][0].where.memberships.some.role).toEqual({ name: { not: RoleName.STAFF } });
  });
});
