import { HAS_EXPLICIT_DATABASE_URL, restoreExplicitEnv } from './helpers/e2e-env';
import { randomUUID } from 'crypto';
import { readFileSync } from 'fs';
import { join } from 'path';
import { MembershipStatus, type Prisma, PrismaClient, RoleName } from '@prisma/client';
import { rolePermissionsKey } from '../src/common/auth/role-permissions';
import { createPgAdapter } from '../src/prisma/pg-adapter';

const API = join(__dirname, '..');
const MIGRATION = join(API, 'prisma', 'migrations', '20270825000100_supervisor_role', 'migration.sql');
const UNDO = join(API, 'scripts', 'undo-supervisor-role.sql');

/** Ends the test's transaction without keeping anything it changed. */
class RollBack extends Error {}

/** The release of the Supervisor role and the way back, run as written, in a transaction that is rolled back. */
describe('Migration: the Supervisor role, there and back (e2e)', () => {
  let prisma: PrismaClient;
  jest.setTimeout(120_000);

  beforeAll(() => {
    if (!HAS_EXPLICIT_DATABASE_URL) return;
    restoreExplicitEnv();
    prisma = new PrismaClient({ adapter: createPgAdapter() });
  });

  afterAll(async () => {
    if (HAS_EXPLICIT_DATABASE_URL) await prisma.$disconnect();
  });

  const unscoped = (tx: Prisma.TransactionClient) => tx.$executeRaw`SELECT set_config('app.allow_unscoped_access', 'true', true)`;

  const run = async (tx: Prisma.TransactionClient, file: string) => {
    const statements = readFileSync(file, 'utf8')
      .split(/\r?\n/)
      .filter((line) => !line.trimStart().startsWith('--'))
      .join('\n')
      .split(/;\s*(?:\n|$)/)
      .map((statement) => statement.trim())
      // Prisma's own list of migrations belongs to the database owner, not to the role these tests run as.
      .filter((statement) => statement && !statement.includes('_prisma_migrations'));
    for (const statement of statements) await tx.$executeRawUnsafe(statement);
    await unscoped(tx);
  };

  it('makes the role, switches the narrow permissions on for who had the wide ones, and can be undone', async () => {
    if (!HAS_EXPLICIT_DATABASE_URL) return;
    const tag = randomUUID().slice(0, 8);
    const ending = prisma.$transaction(
      async (tx) => {
        await unscoped(tx);
        const list = async (name: RoleName) => (await tx.role.findUnique({ where: { name } }))?.permissions as string[] | undefined;
        const roleId = async (name: RoleName) => (await tx.role.findUniqueOrThrow({ where: { name } })).id;

        // As the live database is today: no such role, and lists without the narrow names.
        await run(tx, UNDO);
        expect(await list(RoleName.SUPERVISOR)).toBeUndefined();
        await tx.role.update({ where: { name: RoleName.VIEWER }, data: { permissions: ['shop:read', 'report:view'] } });
        await tx.role.update({ where: { name: RoleName.EMPLOYEE }, data: { permissions: ['shop:read', 'product:read'] } });
        await tx.role.update({ where: { name: RoleName.VENDOR }, data: { permissions: ['vendor_portal:access'] } });
        const company = await tx.company.create({ data: { companyCode: `SRM-${tag}`.toUpperCase(), companyName: `Supervisor role migration ${tag}` } });
        const own = await tx.systemSetting.create({ data: { key: rolePermissionsKey(company.id), value: { SALES: ['shop:write'], VIEWER: ['report:view'], ODD: 'not a list' } } });

        const released = async () => {
          expect(await list(RoleName.SUPERVISOR)).toEqual(expect.arrayContaining(['store:read', 'stock:read', 'goods_issue:create']));
          expect((await list(RoleName.SUPERVISOR))?.filter((permission) => /^(shop|report):/.test(permission))).toEqual([]);
          expect(await list(RoleName.VIEWER)).toEqual(['shop:read', 'report:view', 'material_request:read', 'stock:read', 'store:read']);
          expect(await list(RoleName.EMPLOYEE)).toEqual(['shop:read', 'product:read', 'material_request:read', 'store:read']);
          expect(await list(RoleName.VENDOR)).toEqual(['vendor_portal:access']);
          expect((await tx.systemSetting.findUniqueOrThrow({ where: { id: own.id } })).value).toEqual({ SALES: ['shop:write', 'material_request:write', 'stock_count:write'], VIEWER: ['report:view'], ODD: 'not a list' });
        };
        await run(tx, MIGRATION);
        await released();
        // Again, as after a repeated release: nothing more changes.
        await run(tx, MIGRATION);
        await released();

        const supervisor = await roleId(RoleName.SUPERVISOR);
        const person = await tx.user.create({ data: { name: 'Supervisor', email: `srm-${tag}@e2e.local`, passwordHash: 'not-a-hash', roleId: supervisor } });
        const member = await tx.companyMembership.create({ data: { userId: person.id, companyId: company.id, roleId: supervisor } });
        const invite = (email: string, consumedAt: Date | null) => tx.userInvitation.create({ data: { email: `${email}-${tag}@e2e.local`, roleId: supervisor, tokenHash: randomUUID(), invitedById: person.id, expiresAt: new Date(), consumedAt } });
        const open = await invite('open', null);
        const used = await invite('used', new Date());

        await run(tx, UNDO);
        const employee = await roleId(RoleName.EMPLOYEE);
        expect(await list(RoleName.SUPERVISOR)).toBeUndefined();
        // Employee opens bills, so the person waits until the Owner decides.
        expect(await tx.companyMembership.findUniqueOrThrow({ where: { id: member.id } })).toMatchObject({ roleId: employee, status: MembershipStatus.SUSPENDED });
        expect(await tx.user.findUniqueOrThrow({ where: { id: person.id } })).toMatchObject({ roleId: employee });
        expect(await tx.userInvitation.findMany({ where: { id: { in: [open.id, used.id] } }, select: { id: true, roleId: true } })).toEqual([{ id: used.id, roleId: employee }]);
        throw new RollBack();
      },
      { timeout: 60_000, maxWait: 20_000 },
    );
    await expect(ending).rejects.toBeInstanceOf(RollBack);
  });
});
