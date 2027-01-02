import { RoleName } from '@prisma/client';
import type { RequestUser } from '../../common/types/request-user';
import { HrOffice } from '../../common/auth/hr-office.service';
import { UsersService } from './users.service';

const admin: RequestUser = {
  id: 'admin-1', email: 'admin@example.com', role: RoleName.ADMIN, shopId: 'shop-1', companyId: 'co-1', tenantShopIds: ['shop-1'], permissions: ['user:manage'],
};

describe('UsersService.invite and existing accounts (multi-workspace 4d)', () => {
  function harness(member: unknown) {
    const prisma = {
      employee: { count: jest.fn().mockResolvedValue(0) },
      user: { findFirst: jest.fn().mockResolvedValue(member), findUnique: jest.fn().mockResolvedValue({ id: 'admin-1', shop: null }) },
      role: { findFirst: jest.fn().mockResolvedValue({ id: 'role-sales', name: RoleName.SALES }), findUnique: jest.fn().mockResolvedValue({ id: 'role-sales', name: RoleName.SALES }), findUniqueOrThrow: jest.fn().mockResolvedValue({ id: 'role-sales', name: RoleName.SALES }) },
      shop: { findUnique: jest.fn().mockResolvedValue({ shopName: 'S', companyId: 'co-1', company: { companyName: 'Asha Traders' } }) },
      userInvitation: { count: jest.fn().mockResolvedValue(0) },
      systemSetting: { findUnique: jest.fn().mockResolvedValue(null) },
      company: { findUnique: jest.fn().mockResolvedValue({ companyName: 'Asha Traders' }) },
      $transaction: jest.fn(async () => { throw new Error('stop after the checks'); }),
    } as any;
    const subscriptions = { resolveCompanyIdForUser: jest.fn().mockResolvedValue('co-1'), assertUserLimit: jest.fn() };
    const config = { get: (key: string) => (key === 'WEB_ORIGIN' ? 'https://app.example.com' : undefined) };
    const templates = { prepareTemplateForShop: jest.fn().mockResolvedValue({ enabled: true, subject: 's', text: 't', html: 'h' }) };
    const service = new UsersService(prisma, config as any, { log: jest.fn() } as any, {} as any, subscriptions as any, templates as any, { del: jest.fn() } as any, new HrOffice({ isEnabled: async () => false } as never));
    return { service, prisma };
  }
  const dto = { email: 'Ravi@Example.com', roleId: RoleName.SALES } as any;

  it('lets an admin invite someone who has an account in another workspace', async () => {
    const { service, prisma } = harness(null);
    await expect(service.invite(admin, dto)).rejects.toThrow('stop after the checks');
    expect(prisma.user.findFirst.mock.calls[0][0].where).toEqual(expect.objectContaining({ email: 'ravi@example.com', memberships: { some: expect.objectContaining({ companyId: 'co-1' }) } }));
  });

  it('refuses someone already active here, and points to reactivation for a deactivated one', async () => {
    await expect(harness({ memberships: [{ status: 'ACTIVE', role: { name: 'SALES' } }] }).service.invite(admin, dto)).rejects.toThrow('already a member of your workspace');
    await expect(harness({ memberships: [{ status: 'SUSPENDED', role: { name: 'SALES' } }] }).service.invite(admin, dto)).rejects.toThrow('Reactivate them');
  });

  it('lets an admin invite someone with a staff login to a paid role', async () => {
    await expect(harness({ memberships: [{ status: 'ACTIVE', role: { name: 'STAFF' } }] }).service.invite(admin, dto)).rejects.toThrow('stop after the checks');
  });

  it('leaves the login of somebody whose pay is hidden to the Owner', async () => {
    const { service, prisma } = harness({ id: 'u-9', memberships: [{ status: 'ACTIVE', role: { name: 'STAFF' } }] });
    prisma.employee.count.mockResolvedValue(1);
    await expect(service.invite(admin, dto)).rejects.toMatchObject({ response: { code: 'PAY_HIDDEN' } });
  });

  it('creating a user with a password is refused for an email that already has an account', async () => {
    const { service, prisma } = harness(null);
    prisma.user.findUnique.mockResolvedValue({ id: 'someone' });
    await expect(service.create(admin, { email: 'ravi@example.com', name: 'Ravi', password: 'Long-enough-1', roleId: RoleName.SALES } as any)).rejects.toThrow('Invite them instead');
  });

  it('sends an invitation to see salaries past the mail settings of the workspace, which an Admin can change', async () => {
    const send = async (role: { id: string; name: RoleName; permissions: string[] }) => {
      const { prisma } = harness(null);
      prisma.role = { findFirst: jest.fn().mockResolvedValue(role), findUnique: jest.fn().mockResolvedValue(role), findUniqueOrThrow: jest.fn().mockResolvedValue(role) };
      prisma.$transaction = jest.fn(async (work: (tx: unknown) => unknown) =>
        work({ userInvitation: { updateMany: jest.fn(), create: jest.fn().mockResolvedValue({ id: 'i1', createdAt: new Date() }) } }));
      const mail = { sendPlatformMail: jest.fn(), sendTenantMailOrPlatform: jest.fn() };
      const templates = { prepareTemplateForShop: jest.fn().mockResolvedValue({ enabled: true, subject: 's', text: 't', html: 'h', bcc: ['admin@example.com'] }) };
      const subscriptions = { resolveCompanyIdForUser: jest.fn().mockResolvedValue('co-1'), assertUserLimit: jest.fn() };
      const deps: Record<string, unknown> = { mail, emailNotifications: templates, subscriptions, config: { get: (key: string) => (key === 'WEB_ORIGIN' ? 'https://app.example.com' : undefined) }, audit: { log: jest.fn(), logTenant: jest.fn() }, prisma };
      const service = Object.assign(Object.create(UsersService.prototype), deps) as UsersService;
      await service.invite({ ...admin, role: RoleName.OWNER }, { email: 'ravi@example.com', roleId: role.name } as any);
      return { mail, templates };
    };
    const sales = await send({ id: 'r1', name: RoleName.SALES, permissions: ['quote:read'] });
    expect(sales.mail.sendTenantMailOrPlatform).toHaveBeenCalledTimes(1);
    expect(sales.mail.sendPlatformMail).not.toHaveBeenCalled();

    const accountant = await send({ id: 'r2', name: RoleName.ACCOUNTANT, permissions: ['payroll:read'] });
    expect(accountant.templates.prepareTemplateForShop).not.toHaveBeenCalled();
    expect(accountant.mail.sendTenantMailOrPlatform).not.toHaveBeenCalled();
    const sent = accountant.mail.sendPlatformMail.mock.calls[0][0];
    expect(sent).toMatchObject({ to: 'ravi@example.com', sensitive: true });
    expect(sent).not.toHaveProperty('bcc');
    expect(sent.html).toContain('/invite');
  });
});
