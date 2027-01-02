import { RoleName } from '@prisma/client';
import type { RequestUser } from '../../common/types/request-user';
import { UserInvitationsService } from './user-invitations.service';

const owner = { id: 'owner-1', role: RoleName.OWNER, companyId: 'co-1', shopId: 's1', tenantShopIds: ['s1', 's2'], permissions: ['user:manage'] } as unknown as RequestUser;
const admin = { ...owner, id: 'admin-1', role: RoleName.ADMIN } as RequestUser;
/** A role of one shop that the company lets manage users. */
const ofOneShop = { ...owner, id: 'sales-1', role: RoleName.SALES, accessibleShopIds: ['s2'] } as RequestUser;

function setup(found: object | null, count = 1) {
  const user = { findMany: jest.fn().mockResolvedValue([{ id: 'owner-1', name: 'Asha' }]) };
  const userInvitation = { findMany: jest.fn().mockResolvedValue([]), findFirst: jest.fn().mockResolvedValue(found), updateMany: jest.fn().mockResolvedValue({ count }) };
  const audit = { logTenant: jest.fn() };
  return { userInvitation, audit, service: new UserInvitationsService({ userInvitation, user } as never, audit as never) };
}
const invitation = (role: RoleName) => ({ email: 'ravi@example.com', roleId: 'r1', shopId: 's1', role: { name: role } });

describe('open invitations', () => {
  it('lists those of the company that still work, without HR, and never the secret of the link', async () => {
    const { service, userInvitation } = setup(null);
    const createdAt = new Date('2027-01-02T04:30:00Z');
    userInvitation.findMany.mockResolvedValue([{ id: 'i1', email: 'ravi@example.com', createdAt, invitedById: 'owner-1' }, { id: 'i2', email: 'mala@example.com', createdAt, invitedById: 'has-left' }]);
    expect(await service.open(owner)).toEqual([
      { id: 'i1', email: 'ravi@example.com', invitedAt: createdAt, invitedBy: { id: 'owner-1', name: 'Asha' } },
      { id: 'i2', email: 'mala@example.com', invitedAt: createdAt, invitedBy: null },
    ]);
    const { where, select } = userInvitation.findMany.mock.calls[0][0];
    expect(where).toEqual({ isHr: false, consumedAt: null, expiresAt: { gt: expect.any(Date) }, shop: { companyId: 'co-1' }, shopId: { in: ['s1', 's2'] } });
    expect(Object.keys(select).sort()).toEqual(['createdAt', 'email', 'expiresAt', 'id', 'invitedById', 'name', 'role', 'shop']);
  });

  it('shows somebody of one shop only the invitations to that shop, and cancels no other', async () => {
    const { service, userInvitation } = setup(null);
    await service.open(ofOneShop);
    await expect(service.cancel(ofOneShop, 'i1')).rejects.toMatchObject({ status: 404 });
    for (const asked of [userInvitation.findMany, userInvitation.findFirst]) expect(asked.mock.calls[0][0].where).toMatchObject({ shop: { companyId: 'co-1' }, shopId: { in: ['s2'] } });
  });
});

describe('cancelling an invitation', () => {
  it('ends it once and writes it down', async () => {
    const { service, userInvitation, audit } = setup(invitation(RoleName.SALES));
    expect(await service.cancel(admin, 'i1')).toEqual({ ok: true });
    expect(userInvitation.updateMany).toHaveBeenCalledWith({ where: { id: 'i1', consumedAt: null }, data: { consumedAt: expect.any(Date) } });
    expect(audit.logTenant).toHaveBeenCalledWith(admin, expect.objectContaining({ entityType: 'USER_INVITATION', entityId: 'i1', oldValues: { email: 'ravi@example.com', roleId: 'r1', shopId: 's1' } }));
  });

  it('says so when it was accepted or cancelled before', async () => {
    const { service, audit } = setup(invitation(RoleName.SALES), 0);
    await expect(service.cancel(owner, 'i1')).rejects.toMatchObject({ status: 409, message: 'This invitation was already accepted or cancelled.' });
    expect(audit.logTenant).not.toHaveBeenCalled();
  });

  it('leaves an invitation to the Owner role to an Owner', async () => {
    const { service, userInvitation } = setup(invitation(RoleName.OWNER));
    await expect(service.cancel(admin, 'i1')).rejects.toMatchObject({ status: 403 });
    expect(userInvitation.updateMany).not.toHaveBeenCalled();
    await expect(service.cancel(owner, 'i1')).resolves.toEqual({ ok: true });
  });
});
