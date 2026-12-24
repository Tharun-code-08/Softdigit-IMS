import { ForbiddenException } from '@nestjs/common';
import { HrOffice } from '../../common/auth/hr-office.service';
import { InviteService } from './invite.service';

describe('Existing accounts join by invitation (multi-workspace 4d)', () => {
  const invite = (overrides: Record<string, unknown> = {}) => ({
    id: 'inv-1', email: 'ravi@example.com', consumedAt: null, expiresAt: new Date(Date.now() + 60_000),
    roleId: 'role-sales', shopId: 'shop-b', invitedById: 'owner-b', role: { name: 'SALES' },
    shop: { companyId: 'B', shopName: 'Ravi Main', company: { companyName: 'Ravi Stores' } }, invitedBy: null, ...overrides,
  });
  function setup(found: { status: string; roleId?: string; role?: { name: string } } | null, stage = 'DONE') {
    const membership = found && { roleId: 'role-sales', role: { name: 'SALES' }, ...found };
    const tx = {
      employee: { count: jest.fn().mockResolvedValue(0) },
      userInvitation: { findFirst: jest.fn().mockResolvedValue(invite()), updateMany: jest.fn().mockResolvedValue({ count: 1 }) },
      companyMembership: {
        findUnique: jest.fn().mockResolvedValue(membership),
        upsert: jest.fn(),
        findUniqueOrThrow: jest.fn().mockResolvedValue({ roleId: 'role-sales', defaultShopId: 'shop-b' }),
        updateMany: jest.fn().mockResolvedValue({ count: 1 }),
      },
      user: {
        updateMany: jest.fn().mockResolvedValue({ count: 0 }), findUniqueOrThrow: jest.fn().mockResolvedValue({ onboardingStage: stage }), update: jest.fn(), create: jest.fn() },
      oAuthAccount: { create: jest.fn() },
      session: { updateMany: jest.fn().mockResolvedValue({ count: 0 }) },
    };
    const prisma = {
      userInvitation: { findFirst: jest.fn().mockResolvedValue(invite()) },
      user: { findUnique: jest.fn().mockResolvedValue({ id: 'u1' }) },
      $transaction: jest.fn(async (work: (t: unknown) => unknown) => work(tx)),
    } as any;
    const subscriptions = { assertUserLimit: jest.fn() };
    const service = new InviteService(prisma, { get: jest.fn() } as any, {} as any, subscriptions as any, new HrOffice({ isEnabled: async () => true } as never));
    return { service, prisma, tx, subscriptions };
  }
  const identity = { subject: 'g-1', email: 'ravi@example.com', name: 'Ravi', picture: null };

  it('Google: an account working elsewhere joins B with the invited role, taking a seat; B becomes last-used', async () => {
    const { service, tx, subscriptions } = setup(null);
    await expect(service.acceptWithGoogle('inv-1', identity, 'u1')).resolves.toBe('u1');
    expect(subscriptions.assertUserLimit).toHaveBeenCalledWith('B', tx, 'SALES');
    expect(tx.companyMembership.upsert).toHaveBeenCalledWith(expect.objectContaining({ create: expect.objectContaining({ userId: 'u1', companyId: 'B', roleId: 'role-sales', defaultShopId: 'shop-b' }) }));
    expect(tx.companyMembership.updateMany).toHaveBeenCalledWith({ where: { userId: 'u1', companyId: 'B' }, data: { lastUsedAt: expect.any(Date) } });
    expect(tx.user.update).not.toHaveBeenCalled();
    expect(tx.user.create).not.toHaveBeenCalled();
  });

  it('a removed member invited again is reinstated with the new role', async () => {
    const { service, tx, subscriptions } = setup({ status: 'REMOVED' });
    await service.acceptWithGoogle('inv-1', identity, 'u1');
    expect(subscriptions.assertUserLimit).toHaveBeenCalled();
    expect(tx.companyMembership.upsert).toHaveBeenCalledWith(expect.objectContaining({ update: expect.objectContaining({ status: 'ACTIVE', removedAt: null, roleId: 'role-sales' }) }));
  });

  it('a staff login that accepts another role becomes a paid user, if there is a place', async () => {
    const staff = { status: 'ACTIVE', roleId: 'role-staff', role: { name: 'STAFF' } };
    const { service, tx, subscriptions } = setup(staff);
    await service.acceptWithGoogle('inv-1', identity, 'u1');
    expect(subscriptions.assertUserLimit).toHaveBeenCalledWith('B', tx, 'SALES');
    expect(tx.companyMembership.upsert).toHaveBeenCalledWith(expect.objectContaining({ update: expect.objectContaining({ roleId: 'role-sales' }) }));
    expect(tx.session.updateMany).toHaveBeenCalledWith(expect.objectContaining({ where: expect.objectContaining({ userId: 'u1', authMethod: 'hr_code' }) }));

    const full = setup(staff);
    full.subscriptions.assertUserLimit.mockRejectedValue(new ForbiddenException('full'));
    await expect(full.service.acceptWithGoogle('inv-1', identity, 'u1')).rejects.toThrow('full');
    expect(full.tx.companyMembership.upsert).not.toHaveBeenCalled();
  });

  it('an active member accepting again changes nothing and takes no extra seat', async () => {
    const { service, tx, subscriptions } = setup({ status: 'ACTIVE' });
    await service.acceptWithGoogle('inv-1', identity, 'u1');
    expect(subscriptions.assertUserLimit).not.toHaveBeenCalled();
    expect(tx.companyMembership.upsert).not.toHaveBeenCalled();
  });

  it('someone who had not finished their own sign-up is done once they join', async () => {
    const { service, tx } = setup(null, 'PLAN');
    await service.acceptWithGoogle('inv-1', identity, 'u1');
    expect(tx.user.update).toHaveBeenCalledWith({ where: { id: 'u1' }, data: { onboardingStage: 'DONE' } });
  });

  it('signed in: joins with the invitation sent to their own email and returns the company', async () => {
    const { service, tx } = setup(null);
    await expect(service.joinSignedIn('token-1', { id: 'u1', email: 'Ravi@Example.com' })).resolves.toBe('B');
    expect(tx.userInvitation.updateMany).toHaveBeenCalledWith({ where: { id: 'inv-1', consumedAt: null }, data: { consumedAt: expect.any(Date) } });
  });

  it('signed in as someone else: refused, nothing consumed', async () => {
    const { service, tx } = setup(null);
    await expect(service.joinSignedIn('token-1', { id: 'u2', email: 'other@example.com' })).rejects.toBeInstanceOf(ForbiddenException);
    expect(tx.userInvitation.updateMany).not.toHaveBeenCalled();
  });

  it('an invitation already used cannot be used twice', async () => {
    const { service, tx } = setup(null);
    tx.userInvitation.updateMany.mockResolvedValue({ count: 0 });
    await expect(service.joinSignedIn('token-1', { id: 'u1', email: 'ravi@example.com' })).rejects.toThrow('already accepted');
    expect(tx.companyMembership.upsert).not.toHaveBeenCalled();
  });

  it('the preview tells the invitee an account exists, so they sign in to join', async () => {
    const { service } = setup(null);
    await expect(service.preview('token-1')).resolves.toMatchObject({ accountExists: true, companyName: 'Ravi Stores' });
  });
});
