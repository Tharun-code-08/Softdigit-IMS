import { noEmailAddress } from '../../common/auth/no-email';
import { BadRequestException, ForbiddenException } from '@nestjs/common';
import { RoleName } from '@prisma/client';
import type { RequestUser } from '../../common/types/request-user';
import { HrOffice } from '../../common/auth/hr-office.service';
import { UsersService } from './users.service';

const admin: RequestUser = {
  id: 'admin-1',
  email: 'admin@example.com',
  role: RoleName.ADMIN,
  shopId: 'shop-1',
  companyId: 'co-1',
  tenantShopIds: ['shop-1'],
  permissions: ['user:manage'],
};
const owner: RequestUser = { ...admin, id: 'owner-1', role: RoleName.OWNER };

const ownerRow = {
  id: 'owner-1',
  email: 'owner@example.com',
  roleId: 'role-owner',
  shopId: 'shop-1',
  isActive: true,
  role: { id: 'role-owner', name: RoleName.OWNER },
  // Their membership in co-1: role and home shop as the company sees them.
  memberships: [{ roleId: 'role-owner', defaultShopId: 'shop-1', role: { id: 'role-owner', name: RoleName.OWNER }, defaultShop: null }],
};

const hrOffice = (isOn = false) => new HrOffice({ isEnabled: async () => isOn } as never);

function build(prismaOverrides: Record<string, unknown> = {}) {
  const prisma = {
    user: { findFirst: jest.fn().mockResolvedValue(ownerRow), findUnique: jest.fn().mockResolvedValue(ownerRow), count: jest.fn().mockResolvedValue(0), update: jest.fn() },
    shop: { findUnique: jest.fn().mockResolvedValue({ companyId: 'co-1' }) },
    role: { findFirst: jest.fn(), findMany: jest.fn() },
    systemSetting: { findUnique: jest.fn().mockResolvedValue(null), upsert: jest.fn() },
    // The business template: none, unless a test says so.
    companySetting: { findUnique: jest.fn().mockResolvedValue(null) },
    // Who the person is here, asked again before their login is touched.
    companyMembership: { findUnique: jest.fn().mockResolvedValue({ ...ownerRow.memberships[0], status: 'ACTIVE', isHr: false, seesPay: null }) },
    ...prismaOverrides,
  } as any;
  const audit = { log: jest.fn(), logTenant: jest.fn() } as any;
  const service = new UsersService(prisma, { get: jest.fn() } as any, audit, {} as any, {} as any, {} as any, { del: jest.fn() } as any, hrOffice());
  return { service, prisma };
}

describe('UsersService owner protection', () => {
  it('stops an Admin from resetting the Owner password', async () => {
    const { service, prisma } = build();
    await expect(service.update(admin, 'owner-1', { password: 'NewPassw0rd!' } as any)).rejects.toBeInstanceOf(
      ForbiddenException,
    );
    expect(prisma.user.update).not.toHaveBeenCalled();
  });

  it('stops an Admin from deleting the Owner', async () => {
    const { service } = build();
    await expect(service.remove(admin, 'owner-1')).rejects.toBeInstanceOf(ForbiddenException);
  });

  it('refuses to remove the last active Owner', async () => {
    const { service } = build();
    const other: RequestUser = { ...owner, id: 'owner-2' };
    await expect(service.remove(other, 'owner-1')).rejects.toBeInstanceOf(BadRequestException);
  });

  it('never selects credential columns', async () => {
    const { service, prisma } = build();
    await service.get(owner, 'owner-1');
    expect(prisma.user.findFirst.mock.calls[0][0].omit).toEqual({
      passwordHash: true,
      refreshTokenHash: true,
      mfaSecretEncrypted: true,
      loginProvenAt: true,
      loginProvenFor: true,
      mfaOwnSince: true,
    });
  });
});

describe('UsersService per-company view (multi-workspace)', () => {
  it('finds a person only among the company members and shows their role and shop there', async () => {
    const elsewhere = { ...ownerRow, roleId: 'role-viewer', shopId: 'other-shop', role: { id: 'role-viewer', name: RoleName.VIEWER }, memberships: [{ roleId: 'role-sales', defaultShopId: 'shop-1', role: { id: 'role-sales', name: RoleName.SALES }, defaultShop: { id: 'shop-1' } }] };
    const { service, prisma } = build({ user: { findFirst: jest.fn().mockResolvedValue(elsewhere) } });
    const shown = await service.get(owner, 'owner-1');
    expect(prisma.user.findFirst.mock.calls[0][0].where).toEqual(expect.objectContaining({ id: 'owner-1', memberships: { some: expect.objectContaining({ companyId: 'co-1' }) } }));
    expect(shown).toMatchObject({ roleId: 'role-sales', role: { name: RoleName.SALES }, shopId: 'shop-1' });
    expect(shown).not.toHaveProperty('memberships');
  });

  it('counts other Owners among the company members when protecting the last Owner', async () => {
    const { service, prisma } = build();
    const other: RequestUser = { ...owner, id: 'owner-2' };
    await expect(service.remove(other, 'owner-1')).rejects.toBeInstanceOf(BadRequestException);
    expect(prisma.user.count.mock.calls[0][0].where).toEqual(expect.objectContaining({ memberships: { some: expect.objectContaining({ companyId: 'co-1', role: { name: { in: [RoleName.OWNER] } } }) } }));
  });
});

describe('UsersService role permissions', () => {
  it('saves edits as a company override instead of changing the shared role', async () => {
    const { service, prisma } = build({
      role: { findFirst: jest.fn().mockResolvedValue({ id: 'r-sales', name: RoleName.SALES, permissions: [] }) },
    });
    await service.updateRolePermissions(admin, 'SALES', ['quote:read']);
    expect(prisma.systemSetting.upsert).toHaveBeenCalledWith(
      expect.objectContaining({ where: { key: 'role_permissions_v1:company:co-1' } }),
    );
    expect(prisma.role.update).toBeUndefined();
  });

  it('refuses to edit Owner or Admin permissions', async () => {
    const { service } = build({
      role: { findFirst: jest.fn().mockResolvedValue({ id: 'r-admin', name: RoleName.ADMIN, permissions: [] }) },
    });
    await expect(service.updateRolePermissions(owner, 'ADMIN', ['quote:read'])).rejects.toBeInstanceOf(
      ForbiddenException,
    );
  });

  it('rejects the wildcard permission', async () => {
    const { service } = build({
      role: { findFirst: jest.fn().mockResolvedValue({ id: 'r-sales', name: RoleName.SALES, permissions: [] }) },
    });
    await expect(service.updateRolePermissions(owner, 'SALES', ['*'])).rejects.toBeInstanceOf(BadRequestException);
  });

  // Apps plan S8b: roles:manage given to someone who is not an org admin cannot escalate.
  it('lets a non-admin with roles:manage grant only permissions they hold', async () => {
    const { service, prisma } = build({
      role: { findFirst: jest.fn().mockResolvedValue({ id: 'r-sales', name: RoleName.SALES, permissions: [] }) },
    });
    const manager: RequestUser = { ...admin, id: 'm-1', role: RoleName.INVENTORY_MANAGER, permissions: ['roles:manage', 'quote:read', 'product:read'] };
    await expect(service.updateRolePermissions(manager, 'SALES', ['quote:read', 'user:manage'])).rejects.toThrow('user:manage');
    expect(prisma.systemSetting.upsert).not.toHaveBeenCalled();
    await service.updateRolePermissions(manager, 'SALES', ['quote:read', 'product:read']);
    expect(prisma.systemSetting.upsert).toHaveBeenCalled();
  });
});

// Otherwise an Admin reads every salary by becoming an Accountant, or by taking over the login of one.
describe('UsersService logins that see salaries', () => {
  const accountant = { id: 'r-acc', name: RoleName.ACCOUNTANT, permissions: ['accounting:read', 'payroll:read'] };
  const sales = { id: 'r-sales', name: RoleName.SALES, permissions: ['quote:read'] };
  const row = (role: { id: string; name: RoleName; permissions: string[] }, isActive = true) => ({
    id: 'staff-1', email: 'staff@example.com', roleId: role.id, shopId: 'shop-1', isActive, role,
    memberships: [{ status: isActive ? 'ACTIVE' : 'SUSPENDED', roleId: role.id, defaultShopId: 'shop-1', role, defaultShop: { id: 'shop-1' } }],
  });
  /** A stop after the checks: reaching it means the change was allowed. */
  const allowed = new Error('allowed');
  const start = (target: ReturnType<typeof row> | null, own: object | null = null, marks: object = {}) =>
    build({
      user: { findFirst: jest.fn().mockResolvedValueOnce(target).mockResolvedValue(null), findUnique: jest.fn().mockResolvedValue(null), findUniqueOrThrow: jest.fn().mockRejectedValue(allowed), count: jest.fn().mockResolvedValue(1) },
      company: { findUnique: jest.fn().mockResolvedValue({ companyName: 'Co' }) },
      companyMembership: { count: jest.fn().mockResolvedValue(0), findFirst: jest.fn(), findUnique: jest.fn().mockResolvedValue(target && { ...target.memberships[0], isHr: false, seesPay: null, ...marks }) },
      role: { findUnique: jest.fn(async ({ where }: { where: { id: string } }) => [accountant, sales].find((role) => role.id === where.id)), findFirst: jest.fn(async ({ where }: { where: { name: string } }) => [accountant, sales].find((role) => role.name === where.name)) },
      systemSetting: { findUnique: jest.fn().mockResolvedValue(own && { value: own }), upsert: jest.fn() },
    }).service;
  const refused = /can see salaries/;

  it('only the Owner gives such a role, takes over such a login, or switches it on again', async () => {
    await expect(start(row(sales)).update(admin, 'staff-1', { roleId: RoleName.ACCOUNTANT } as any)).rejects.toThrow(refused);
    await expect(start(row(sales)).update(owner, 'staff-1', { roleId: RoleName.ACCOUNTANT } as any)).rejects.toBe(allowed);
    for (const change of [{ password: 'NewPassw0rd!' }, { email: 'mine@example.com' }]) {
      await expect(start(row(accountant)).update(admin, 'staff-1', change as any)).rejects.toThrow(refused);
    }
    await expect(start(row(accountant, false)).update(admin, 'staff-1', { isActive: true } as any)).rejects.toThrow(refused);
    await expect(start(null).invite(admin, { email: 'x@example.com', roleId: RoleName.ACCOUNTANT } as any)).rejects.toThrow(refused);
    await expect(start(null).create(admin, { name: 'X', email: 'x@example.com', password: 'long-enough-pass', roleId: RoleName.ACCOUNTANT, shopId: 'shop-1' })).rejects.toThrow(refused);
  });

  it('an Admin may still change other things of an Accountant; the form sends the same role along', async () => {
    await expect(start(row(accountant)).update(admin, 'staff-1', { name: 'New name', roleId: RoleName.ACCOUNTANT } as any)).rejects.toBe(allowed);
  });

  it('goes by what the role may do in this company, not by its name', async () => {
    await expect(start(row(sales), { SALES: ['payroll:read'] }).update(admin, 'staff-1', { password: 'NewPassw0rd!' } as any)).rejects.toThrow(refused);
    await expect(start(row(accountant), { ACCOUNTANT: ['accounting:read'] }).update(admin, 'staff-1', { password: 'NewPassw0rd!' } as any)).rejects.toBe(allowed);
  });

  it('goes by the marks of the person too: somebody in HR, or with the Owner’s yes or no', async () => {
    for (const marks of [{ isHr: true }, { seesPay: true }]) {
      await expect(start(row(sales), null, marks).update(admin, 'staff-1', { password: 'NewPassw0rd!' } as any)).rejects.toThrow(refused);
      await expect(start(row(sales, false), null, marks).update(admin, 'staff-1', { isActive: true } as any)).rejects.toThrow(refused);
    }
    await expect(start(row(accountant), null, { seesPay: false }).update(admin, 'staff-1', { password: 'NewPassw0rd!' } as any)).rejects.toBe(allowed);
  });

  it('only the Owner adds these permissions to a role; an Admin may save a list that already has them', async () => {
    await expect(start(row(sales)).updateRolePermissions(admin, 'SALES', ['quote:read', 'payroll:read'])).rejects.toThrow(/Only the organisation owner/);
    await expect(start(row(sales)).updateRolePermissions(owner, 'SALES', ['quote:read', 'payroll:read'])).resolves.toBeDefined();
    await expect(start(row(sales)).updateRolePermissions(admin, 'ACCOUNTANT', ['accounting:read', 'shop:read', 'payroll:read'])).resolves.toBeDefined();
  });
});

describe('UsersService Supervisor role (Guest house template only)', () => {
  const supervisor = { id: 'r-sup', name: RoleName.SUPERVISOR, permissions: ['stock:read'] };
  const sales = { id: 'r-sales', name: RoleName.SALES, permissions: [] };
  const role = { findFirst: jest.fn().mockResolvedValue(supervisor), findUnique: jest.fn().mockResolvedValue(supervisor), findMany: jest.fn().mockResolvedValue([sales, supervisor]) };
  const on = (template: string | null) => ({ role, companySetting: { findUnique: jest.fn().mockResolvedValue(template ? { value: template } : null) } });
  const nobody = { user: { findUnique: jest.fn().mockResolvedValue(null), findFirst: jest.fn().mockResolvedValue(null) }, company: { findUnique: jest.fn().mockResolvedValue({ companyName: 'Acme' }) } };
  const holding = (held: { id: string; name: RoleName }) => ({ user: { findFirst: jest.fn().mockResolvedValue({ ...ownerRow, id: 'u-2', role: held, memberships: [{ roleId: held.id, defaultShopId: 'shop-1', role: held, defaultShop: null }] }) } });

  it('shows the role only to a guest house', async () => {
    expect((await build(on('guest-house')).service.listRoles(owner)).map((r) => r.name)).toEqual([RoleName.SALES, RoleName.SUPERVISOR]);
    for (const template of [null, 'retail']) expect((await build(on(template)).service.listRoles(owner)).map((r) => r.name)).toEqual([RoleName.SALES]);
  });

  it('refuses it in any other workspace: new person, invitation, change of role and change of rights', async () => {
    const refused = /only for workspaces on the Guest house template/;
    const { service, prisma } = build({ ...on('retail'), ...nobody });
    await expect(service.create(owner, { name: 'Ravi', email: 'r@example.com', password: 'Passw0rd!x', roleId: 'SUPERVISOR', shopId: 'shop-1' } as any)).rejects.toThrow(refused);
    await expect(service.invite(owner, { email: 'r@example.com', roleId: 'SUPERVISOR', shopId: 'shop-1' } as any)).rejects.toThrow(refused);
    await expect(service.updateRolePermissions(owner, 'SUPERVISOR', ['product:read'])).rejects.toThrow(refused);
    expect(prisma.systemSetting.upsert).not.toHaveBeenCalled();
    await expect(build({ ...on(null), ...holding(sales) }).service.update(owner, 'u-2', { roleId: 'SUPERVISOR' } as any)).rejects.toThrow(refused);
  });

  it('lets a guest house change what its supervisors may do', async () => {
    const { service, prisma } = build(on('guest-house'));
    await service.updateRolePermissions(owner, 'SUPERVISOR', ['product:read']);
    expect(prisma.systemSetting.upsert).toHaveBeenCalled();
  });
});

describe('UsersService staff logins', () => {
  const staffRole = { id: 'r-staff', name: RoleName.STAFF, permissions: [] };
  const roles = { findFirst: jest.fn().mockResolvedValue(staffRole), findUnique: jest.fn().mockResolvedValue(staffRole), findMany: jest.fn().mockResolvedValue([staffRole, { id: 'r-sales', name: RoleName.SALES, permissions: ['quote:read'] }]) };

  it('leaves the staff role out of the roles a company can pick', async () => {
    const { service } = build({ role: roles });
    expect((await service.listRoles(owner)).map((r) => r.name)).toEqual([RoleName.SALES]);
  });

  it('nobody gives the staff role on the Users page, not even the Owner', async () => {
    const { service } = build({ role: roles, user: { findUnique: jest.fn().mockResolvedValue(null), findFirst: jest.fn().mockResolvedValue(null) }, company: { findUnique: jest.fn().mockResolvedValue({ companyName: 'Acme' }) } });
    const create = service.create(owner, { name: 'Priya', email: 'p@example.com', password: 'Passw0rd!x', roleId: 'STAFF', shopId: 'shop-1' } as any);
    await expect(create).rejects.toThrow('Staff logins are given from the employee page');
    await expect(service.invite(owner, { email: 'p@example.com', roleId: 'STAFF', shopId: 'shop-1' } as any)).rejects.toThrow('Staff logins are given from the employee page');
  });

  it('nobody turns a paid user into a staff login there, which would free a paid place', async () => {
    const sales = { ...ownerRow, id: 'u-2', role: { id: 'r-sales', name: RoleName.SALES }, memberships: [{ roleId: 'r-sales', defaultShopId: 'shop-1', role: { id: 'r-sales', name: RoleName.SALES }, defaultShop: null }] };
    const { service } = build({ role: roles, user: { findFirst: jest.fn().mockResolvedValue(sales) } });
    await expect(service.update(owner, 'u-2', { roleId: 'STAFF' } as any)).rejects.toThrow('Staff logins are given from the employee page');
  });

  it('refuses to change what staff logins may do', async () => {
    const { service, prisma } = build({ role: roles });
    await expect(service.updateRolePermissions(owner, 'STAFF', ['product:read'])).rejects.toBeInstanceOf(ForbiddenException);
    expect(prisma.systemSetting.upsert).not.toHaveBeenCalled();
  });

  it('a staff login that gets another role takes a paid place', async () => {
    const person = { ...ownerRow, id: 'u-3', roleId: 'r-staff', role: staffRole, memberships: [{ roleId: 'r-staff', defaultShopId: 'shop-1', role: staffRole, defaultShop: null }] };
    const salesRole = { id: 'r-sales', name: RoleName.SALES, permissions: [] };
    const { service, prisma } = build({
      role: { findFirst: jest.fn().mockResolvedValue(salesRole), findUnique: jest.fn().mockResolvedValue(salesRole) },
      user: { findFirst: jest.fn().mockResolvedValue(person), findUniqueOrThrow: jest.fn().mockResolvedValue({ isActive: true }), update: jest.fn().mockResolvedValue({ id: 'u-3' }) },
    });
    const assertUserLimit = jest.fn().mockRejectedValue(new ForbiddenException('full'));
    (service as any).subscriptions = { assertUserLimit };
    (service as any).lastUsedHere = jest.fn().mockResolvedValue(true);
    prisma.$transaction = jest.fn((run: (tx: unknown) => unknown) => run({ ...prisma, $queryRaw: jest.fn(), companyMembership: { update: jest.fn(), findUnique: jest.fn().mockResolvedValue({ status: 'ACTIVE', role: staffRole, isHr: false, seesPay: null }) } }));
    await expect(service.update(owner, 'u-3', { roleId: 'SALES' } as any)).rejects.toThrow('full');
    expect(assertUserLimit).toHaveBeenCalledWith('co-1', expect.anything(), RoleName.SALES);

    // One who joined by mobile number only could not sign in to a paid login.
    person.email = noEmailAddress();
    await expect(service.update(owner, 'u-3', { roleId: 'SALES' } as any)).rejects.toThrow('has no email yet');
    (service as any).belongsElsewhere = jest.fn().mockResolvedValue(false);
    // Setting only an email or a password would open the login to whoever set it.
    await expect(service.update(owner, 'u-3', { email: 'x@example.com' } as any)).rejects.toThrow('no email or password to set');
    await expect(service.update(owner, 'u-3', { password: 'Passw0rd!x' } as any)).rejects.toThrow('no email or password to set');
  });
});

describe('UsersService platform admin emails', () => {
  // Platform admin status follows the account's email, so a tenant must not be
  // able to put an allowlisted address on an account it controls.
  function buildWithAllowlist() {
    const prisma = { user: { findUnique: jest.fn() } } as any;
    const config = { get: jest.fn((key: string) => (key === 'PLATFORM_ADMIN_EMAILS' ? 'root@platform.test' : undefined)) } as any;
    const service = new UsersService(prisma, config, { log: jest.fn() } as any, {} as any, {} as any, {} as any, { del: jest.fn() } as any, hrOffice());
    return { service, prisma };
  }

  it('refuses to create a user with an allowlisted email', async () => {
    const { service, prisma } = buildWithAllowlist();
    await expect(
      service.create(owner, { name: 'Mallory', email: 'Root@Platform.test', password: 'long-enough-pass', roleId: 'role-staff', shopId: 'shop-1' }),
    ).rejects.toBeInstanceOf(ForbiddenException);
    expect(prisma.user.findUnique).not.toHaveBeenCalled();
  });

  it('refuses to invite an allowlisted email', async () => {
    const { service, prisma } = buildWithAllowlist();
    await expect(service.invite(owner, { email: 'root@platform.test', roleId: 'role-staff' } as any)).rejects.toBeInstanceOf(
      ForbiddenException,
    );
    expect(prisma.user.findUnique).not.toHaveBeenCalled();
  });
});

describe('UsersService per-company suspend and remove (multi-workspace)', () => {
  const staffRow = (pointerCompany = 'co-1') => ({
    id: 'staff-1', email: 'staff@example.com', roleId: 'role-sales', shopId: 'shop-1', isActive: true,
    role: { id: 'role-sales', name: RoleName.SALES }, shop: { id: 'shop-1', companyId: pointerCompany },
    memberships: [{ status: 'ACTIVE', roleId: 'role-sales', defaultShopId: 'shop-1', role: { id: 'role-sales', name: RoleName.SALES }, defaultShop: { id: 'shop-1' } }],
  });
  function harness(row = staffRow(), membershipStatus = 'ACTIVE') {
    const tx = {
      user: { update: jest.fn().mockResolvedValue(row), findUniqueOrThrow: jest.fn().mockResolvedValue(row) },
      $queryRaw: jest.fn(),
      employee: { count: jest.fn().mockResolvedValue(0) },
      systemSetting: { findUnique: jest.fn().mockResolvedValue(null) },
      companyMembership: { update: jest.fn(), findUnique: jest.fn().mockResolvedValue({ ...row.memberships[0], isHr: false, seesPay: null }), findUniqueOrThrow: jest.fn().mockResolvedValue({ status: membershipStatus, role: { name: RoleName.SALES } }) },
      session: { updateMany: jest.fn() },
      trustedMfaDevice: { updateMany: jest.fn() },
      hrRequest: { findMany: jest.fn().mockResolvedValue([]) },
    };
    const prisma = {
      trustedAppDevice: { updateMany: jest.fn() },
      stepUpDevice: { deleteMany: jest.fn() },
      user: { findFirst: jest.fn().mockResolvedValue(row), findUniqueOrThrow: jest.fn().mockResolvedValue({ isActive: row.isActive }), count: jest.fn().mockResolvedValue(1), update: jest.fn() },
      // The person's most recently used membership (pointerCompany in the fixture).
      companyMembership: { findFirst: jest.fn().mockResolvedValue({ companyId: row.shop.companyId }), findUnique: tx.companyMembership.findUnique },
      role: { findFirst: jest.fn().mockResolvedValue({ id: 'role-viewer', name: RoleName.VIEWER }), findMany: jest.fn(), findUnique: jest.fn().mockResolvedValue({ id: 'role-viewer', name: RoleName.VIEWER }) },
      systemSetting: { findUnique: jest.fn().mockResolvedValue(null), upsert: jest.fn() },
      userChannelLink: { findMany: jest.fn().mockResolvedValue([]) },
      $transaction: jest.fn(async (work: (t: unknown) => unknown) => work(tx)),
    } as any;
    const subscriptions = { assertUserLimit: jest.fn() };
    const audit = { log: jest.fn(), logTenant: jest.fn() } as any;
    const accountEmails = { membershipChanged: jest.fn().mockResolvedValue(undefined), createdByAdmin: jest.fn().mockResolvedValue(undefined) };
    const service = new UsersService(prisma, { get: jest.fn() } as any, audit, {} as any, subscriptions as any, {} as any, { del: jest.fn() } as any, hrOffice(), undefined, accountEmails as any);
    return { service, prisma, tx, subscriptions, audit, accountEmails };
  }

  it('removing ends the membership here and their sessions here, never the account', async () => {
    const { service, prisma, tx } = harness();
    await service.remove(admin, 'staff-1');
    expect(tx.companyMembership.update).toHaveBeenCalledWith({ where: { userId_companyId: { userId: 'staff-1', companyId: 'co-1' } }, data: { status: 'REMOVED', removedAt: expect.any(Date), isHr: false, seesPay: null, ownEmployeeId: null, workEndedAt: null, sendsUntil: null } });
    expect(tx.session.updateMany).toHaveBeenCalledWith({ where: { userId: 'staff-1', revokedAt: null, OR: [{ activeCompanyId: 'co-1' }, { activeCompanyId: null }] }, data: { revokedAt: expect.any(Date) } });
    expect(prisma.user.update).not.toHaveBeenCalled();
  });

  it('deactivating suspends the membership here and leaves the account enabled', async () => {
    const { service, tx } = harness();
    await service.update(admin, 'staff-1', { isActive: false } as any);
    expect(tx.companyMembership.update).toHaveBeenCalledWith({ where: { userId_companyId: { userId: 'staff-1', companyId: 'co-1' } }, data: { status: 'SUSPENDED', workEndedAt: null, sendsUntil: null } });
    expect(tx.user.update.mock.calls[0][0].data.isActive).toBeUndefined();
    expect(tx.session.updateMany).toHaveBeenCalled();
  });

  it('reactivating a suspended member takes a seat again', async () => {
    const { service, tx, subscriptions } = harness(staffRow(), 'SUSPENDED');
    await service.update(admin, 'staff-1', { isActive: true } as any);
    expect(subscriptions.assertUserLimit).toHaveBeenCalledWith('co-1', tx, RoleName.SALES);
    expect(tx.companyMembership.update).toHaveBeenCalledWith({ where: { userId_companyId: { userId: 'staff-1', companyId: 'co-1' } }, data: { status: 'ACTIVE', removedAt: null } });
  });

  it("a role change here is written to this company's membership only, never the account row", async () => {
    const { service, tx } = harness(staffRow('co-1'));
    await service.update(admin, 'staff-1', { roleId: RoleName.VIEWER } as any);
    expect(tx.user.update.mock.calls[0][0].data.roleId).toBeUndefined();
    expect(tx.user.update.mock.calls[0][0].data.shopId).toBeUndefined();
    expect(tx.companyMembership.update).toHaveBeenCalledWith({ where: { userId_companyId: { userId: 'staff-1', companyId: 'co-1' } }, data: { roleId: 'role-viewer', defaultShopId: undefined, seesPay: null, workEndedAt: null, sendsUntil: null } });
  });

  it('tells the person when they are removed or their access is paused here', async () => {
    const removed = harness();
    await removed.service.remove(admin, 'staff-1');
    expect(removed.accountEmails.membershipChanged).toHaveBeenCalledWith('staff-1', 'co-1', admin.id, { type: 'removed' });
    const paused = harness();
    await paused.service.update(admin, 'staff-1', { isActive: false } as any);
    expect(paused.accountEmails.membershipChanged).toHaveBeenCalledWith('staff-1', 'co-1', admin.id, { type: 'paused' });
    // A name-only edit sends nothing.
    const renamed = harness();
    await renamed.service.update(admin, 'staff-1', { name: 'Renamed' } as any);
    expect(renamed.accountEmails.membershipChanged).not.toHaveBeenCalled();
  });

  it('switching off is the same as deactivating, and is refused for oneself', async () => {
    const { service, prisma, tx, accountEmails } = harness();
    await service.switchOff(admin, 'staff-1');
    expect(tx.companyMembership.update).toHaveBeenCalledWith({ where: { userId_companyId: { userId: 'staff-1', companyId: 'co-1' } }, data: { status: 'SUSPENDED', workEndedAt: null, sendsUntil: null } });
    expect(tx.session.updateMany).toHaveBeenCalled();
    expect(accountEmails.membershipChanged).toHaveBeenCalledWith('staff-1', 'co-1', admin.id, { type: 'paused' });
    // The account, with its phones, is theirs: they may work in another company.
    expect(prisma.stepUpDevice.deleteMany).not.toHaveBeenCalled();

    const own = harness();
    const self = { ...admin, id: 'staff-1' };
    for (const step of [() => own.service.switchOff(self, 'staff-1'), () => own.service.update(self, 'staff-1', { isActive: false })]) {
      await expect(step()).rejects.toMatchObject({ status: 400, message: 'You cannot disable your own account' });
    }
    expect(own.tx.companyMembership.update).not.toHaveBeenCalled();
  });

  it('from a phone app, letting somebody in or changing what they may do asks who is there; anything else does not', async () => {
    const onPhone = { ...admin, appDeviceId: 'phone-1' };
    const asked = { status: 403, response: { code: 'STEP_UP_REQUIRED' } };
    await expect(harness().service.update(onPhone, 'staff-1', { roleId: RoleName.VIEWER }, {})).rejects.toMatchObject(asked);
    const off = staffRow();
    off.memberships[0].status = 'SUSPENDED';
    await expect(harness(off, 'SUSPENDED').service.update(onPhone, 'staff-1', { isActive: true }, {})).rejects.toMatchObject(asked);
    // Without the headers of a request nothing is taken for confirmed.
    await expect(harness().service.update(onPhone, 'staff-1', { roleId: RoleName.VIEWER })).rejects.toMatchObject(asked);

    await harness().service.update(onPhone, 'staff-1', { name: 'Renamed' }, {});
    await harness().service.switchOff(onPhone, 'staff-1');
    await harness().service.update(admin, 'staff-1', { roleId: RoleName.VIEWER }, {});
  });

  it('tells when their place here was last written, beside the time of the account', async () => {
    const [account, here] = [new Date('2026-12-01T00:00:00Z'), new Date('2027-01-02T00:00:00Z')];
    const row = { ...staffRow(), updatedAt: account };
    Object.assign(row.memberships[0], { updatedAt: here });
    await expect(harness(row).service.get(admin, 'staff-1')).resolves.toMatchObject({ updatedAt: account, membershipUpdatedAt: here });
  });

  it('a suspended member is shown as inactive here', async () => {
    const row = staffRow();
    row.memberships[0].status = 'SUSPENDED';
    const { service } = harness(row);
    await expect(service.get(admin, 'staff-1')).resolves.toMatchObject({ isActive: false });
  });
});

describe('UsersService email and password of a shared account (multi-workspace)', () => {
  const memberRow = (role: RoleName = RoleName.SALES, email = 'staff@example.com') => ({
    id: 'staff-1', email, roleId: `role-${role}`, shopId: 'shop-1', isActive: true,
    role: { id: `role-${role}`, name: role }, shop: { id: 'shop-1', companyId: 'co-1' },
    memberships: [{ status: 'ACTIVE', roleId: `role-${role}`, defaultShopId: 'shop-1', role: { id: `role-${role}`, name: role }, defaultShop: { id: 'shop-1' } }],
  });
  function harness(row = memberRow(), opts: { otherCompanies?: number; accountActive?: boolean; allowlist?: string } = {}) {
    const tx = {
      user: { update: jest.fn().mockResolvedValue(row), findUniqueOrThrow: jest.fn().mockResolvedValue(row) },
      $queryRaw: jest.fn(),
      employee: { count: jest.fn().mockResolvedValue(0) },
      systemSetting: { findUnique: jest.fn().mockResolvedValue(null) },
      companyMembership: { update: jest.fn(), findUnique: jest.fn().mockResolvedValue({ ...row.memberships[0], isHr: false, seesPay: null }), findUniqueOrThrow: jest.fn().mockResolvedValue({ status: 'ACTIVE', role: { name: RoleName.SALES } }) },
      session: { updateMany: jest.fn() },
      trustedMfaDevice: { updateMany: jest.fn() },
      hrRequest: { findMany: jest.fn().mockResolvedValue([]) },
    };
    const prisma = {
      trustedAppDevice: { updateMany: jest.fn() },
      stepUpDevice: { deleteMany: jest.fn() },
      user: { findFirst: jest.fn().mockImplementation(({ where }) => (where.email ? null : row)), findUniqueOrThrow: jest.fn().mockResolvedValue({ isActive: opts.accountActive ?? true }), count: jest.fn().mockResolvedValue(1), update: jest.fn() },
      companyMembership: { findFirst: jest.fn().mockResolvedValue({ companyId: 'co-1' }), findUnique: tx.companyMembership.findUnique, count: jest.fn().mockResolvedValue(opts.otherCompanies ?? 0) },
      systemSetting: { findUnique: jest.fn().mockResolvedValue(null), upsert: jest.fn() },
      userChannelLink: { findMany: jest.fn().mockResolvedValue([]) },
      $transaction: jest.fn(async (work: (t: unknown) => unknown) => work(tx)),
    } as any;
    const config = { get: jest.fn((key: string) => (key === 'PLATFORM_ADMIN_EMAILS' ? (opts.allowlist ?? '') : undefined)) };
    const service = new UsersService(prisma, config as any, { log: jest.fn(), logTenant: jest.fn() } as any, {} as any, { assertUserLimit: jest.fn() } as any, {} as any, { del: jest.fn() } as any, hrOffice());
    return { service, prisma, tx };
  }

  it('refuses to set the password of someone who also belongs to another company', async () => {
    const { service, prisma, tx } = harness(memberRow(), { otherCompanies: 1 });
    await expect(service.update(admin, 'staff-1', { password: 'NewPassw0rd!' } as any)).rejects.toBeInstanceOf(ForbiddenException);
    expect(prisma.companyMembership.count).toHaveBeenCalledWith({ where: { userId: 'staff-1', status: { not: 'REMOVED' }, companyId: { not: 'co-1' } } });
    expect(tx.user.update).not.toHaveBeenCalled();
  });

  it('refuses to change the email of someone who also belongs to another company', async () => {
    const { service, tx } = harness(memberRow(), { otherCompanies: 2 });
    await expect(service.update(admin, 'staff-1', { email: 'new@example.com' } as any)).rejects.toBeInstanceOf(ForbiddenException);
    expect(tx.user.update).not.toHaveBeenCalled();
  });

  it("still sets the password of an account that is this company's alone", async () => {
    const { service, prisma, tx } = harness(memberRow(), { otherCompanies: 0 });
    await service.update(admin, 'staff-1', { password: 'NewPassw0rd!' } as any);
    expect(tx.user.update.mock.calls[0][0].data.passwordHash).toEqual(expect.any(String));
    // The Admin knows this password, so nothing shows any more that the login is the person's own.
    expect(tx.user.update.mock.calls[0][0].data.loginProvenAt).toBeNull();
    expect(tx.session.updateMany).toHaveBeenCalled();
    // No phone confirms by fingerprint any more until it has confirmed with a code.
    expect(prisma.stepUpDevice.deleteMany).toHaveBeenCalledWith({ where: { userId: 'staff-1' } });
  });

  it('a name-only change, or sending the current email, needs no credential checks', async () => {
    const { service, prisma, tx } = harness(memberRow(), { otherCompanies: 3 });
    await service.update(admin, 'staff-1', { name: 'Renamed', email: 'Staff@Example.com' } as any);
    expect(prisma.companyMembership.count).not.toHaveBeenCalled();
    expect(tx.user.update.mock.calls[0][0].data.loginProvenAt).toBeUndefined();
  });

  it('refuses to move an account onto a platform admin address', async () => {
    const { service, tx } = harness(memberRow(), { allowlist: 'root@platform.test' });
    await expect(service.update(admin, 'staff-1', { email: ' Root@Platform.test ' } as any)).rejects.toBeInstanceOf(ForbiddenException);
    expect(tx.user.update).not.toHaveBeenCalled();
  });

  it("refuses to change a platform admin account's password from a company", async () => {
    const { service, tx } = harness(memberRow(RoleName.SALES, 'root@platform.test'), { allowlist: 'root@platform.test' });
    await expect(service.update(admin, 'staff-1', { password: 'NewPassw0rd!' } as any)).rejects.toBeInstanceOf(ForbiddenException);
    expect(tx.user.update).not.toHaveBeenCalled();
  });

  it("stops a non-administrator holding user:manage from setting an Admin's password", async () => {
    const manager: RequestUser = { ...admin, id: 'manager-1', role: RoleName.INVENTORY_MANAGER };
    const { service, tx } = harness(memberRow(RoleName.ADMIN));
    await expect(service.update(manager, 'staff-1', { password: 'NewPassw0rd!' } as any)).rejects.toBeInstanceOf(ForbiddenException);
    expect(tx.user.update).not.toHaveBeenCalled();
  });

  it('reactivating here does not re-enable a switched-off account that belongs to another company', async () => {
    const { service, tx } = harness(memberRow(), { otherCompanies: 1, accountActive: false });
    await service.update(admin, 'staff-1', { isActive: true } as any);
    expect(tx.user.update.mock.calls[0][0].data.isActive).toBeUndefined();
  });

  it("reactivating re-enables a switched-off account that is this company's alone", async () => {
    const { service, tx } = harness(memberRow(), { otherCompanies: 0, accountActive: false });
    await service.update(admin, 'staff-1', { isActive: true } as any);
    expect(tx.user.update.mock.calls[0][0].data.isActive).toBe(true);
  });
});
