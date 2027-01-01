import { HAS_EXPLICIT_DATABASE_URL, restoreExplicitEnv } from './helpers/e2e-env';
import { randomBytes, randomUUID } from 'crypto';
import { readFileSync } from 'fs';
import { join } from 'path';
import { MembershipStatus, type Prisma, PrismaClient, RoleName } from '@prisma/client';
import { rolePermissionsKey } from '../src/common/auth/role-permissions';
import { createPgAdapter } from '../src/prisma/pg-adapter';

const MIGRATION = join(__dirname, '..', 'prisma', 'migrations', '20270821000100_grant_returns_no_bill', 'migration.sql');

/** Ends the test's transaction without keeping anything it changed. */
class Undo extends Error {}

/**
 * The migration that gives returns:no_bill to owners, admins and inventory managers, and to the API keys of those who
 * hold it. It is run here as `prisma migrate deploy` runs it, as the app's database role (row security applies), inside
 * a transaction that is rolled back.
 */
describe('Migration: a return without a bill gets its own permission (e2e)', () => {
  const enabled = HAS_EXPLICIT_DATABASE_URL;
  let prisma: PrismaClient;
  jest.setTimeout(120_000);

  beforeAll(() => {
    if (!enabled) return;
    restoreExplicitEnv();
    prisma = new PrismaClient({ adapter: createPgAdapter() });
  });

  afterAll(async () => {
    if (enabled) await prisma.$disconnect();
  });

  /** The migration's statements, comments left out. */
  const statements = () =>
    readFileSync(MIGRATION, 'utf8')
      .split(/\r?\n/)
      .filter((line) => !line.trimStart().startsWith('--'))
      .join('\n')
      .split(/;\s*(?:\n|$)/)
      .map((statement) => statement.trim())
      .filter(Boolean);

  const unscoped = (tx: Prisma.TransactionClient, on: boolean) => tx.$executeRaw`SELECT set_config('app.allow_unscoped_access', ${on ? 'true' : 'false'}, true)`;

  /** Runs the migration; returns the rows each of its UPDATEs changed: roles, company role lists, API keys. */
  const migrate = async (tx: Prisma.TransactionClient) => {
    await unscoped(tx, false);
    const changed: number[] = [];
    for (const statement of statements()) {
      const rows = await tx.$executeRawUnsafe(statement);
      if (/^UPDATE\b/i.test(statement)) changed.push(rows);
    }
    await unscoped(tx, true);
    return changed;
  };

  it('reaches a company’s own lists and the working keys of those who hold it, once', async () => {
    if (!enabled) return;
    expect(statements().map((s) => s.match(/^(SELECT set_config|UPDATE \w+)/)?.[0])).toEqual(['SELECT set_config', 'UPDATE roles', 'UPDATE system_settings', 'UPDATE api_keys', 'SELECT set_config']);
    const tag = randomUUID().slice(0, 8);

    const run = prisma.$transaction(
      async (tx) => {
        await unscoped(tx, true);
        const company = await tx.company.create({ data: { companyCode: `RNB-${tag}`.toUpperCase(), companyName: `No bill returns ${tag}` } });
        for (const name of [RoleName.OWNER, RoleName.INVENTORY_MANAGER, RoleName.SALES]) {
          await tx.role.update({ where: { name }, data: { permissions: ['shop:write'] } });
        }
        const lists = await tx.systemSetting.create({
          data: { key: rolePermissionsKey(company.id), value: { INVENTORY_MANAGER: ['shop:write', 'product:read'], SALES: ['shop:write'] } },
        });

        const member = async (who: string, roleName: RoleName, status: MembershipStatus = MembershipStatus.ACTIVE) => {
          const role = await tx.role.findFirstOrThrow({ where: { name: roleName } });
          const user = await tx.user.create({ data: { name: who, email: `rnb-${who}-${tag}@e2e.local`, passwordHash: 'not-a-hash', roleId: role.id } });
          await tx.companyMembership.create({ data: { userId: user.id, companyId: company.id, roleId: role.id, status } });
          return user.id;
        };
        const owner = await member('owner', RoleName.OWNER);
        const manager = await member('manager', RoleName.INVENTORY_MANAGER);
        const seller = await member('seller', RoleName.SALES);
        const gone = await member('gone', RoleName.OWNER, MembershipStatus.REMOVED);

        const key = async (createdById: string, permissions: string[], more: { revokedAt?: Date; expiresAt?: Date } = {}) =>
          (await tx.apiKey.create({ data: { companyId: company.id, name: 'k', prefix: `sdk_${randomBytes(4).toString('hex')}`, keyHash: randomBytes(32).toString('hex'), permissions, createdById, ...more } })).id;
        const past = new Date(Date.now() - 86_400_000);
        const ownerKey = await key(owner, ['shop:write']);
        const managerKey = await key(manager, ['shop:read', 'shop:write']);
        const readKey = await key(owner, ['shop:read']);
        const sellerKey = await key(seller, ['shop:write']);
        const goneKey = await key(gone, ['shop:write']);
        const revokedKey = await key(owner, ['shop:write'], { revokedAt: past });
        const expiredKey = await key(owner, ['shop:write'], { expiresAt: past });

        await migrate(tx);

        const own = (await tx.systemSetting.findUniqueOrThrow({ where: { id: lists.id } })).value;
        expect(own).toEqual({ INVENTORY_MANAGER: ['shop:write', 'product:read', 'returns:no_bill'], SALES: ['shop:write'] });
        const keys = Object.fromEntries((await tx.apiKey.findMany({ where: { companyId: company.id }, select: { id: true, permissions: true } })).map((k) => [k.id, k.permissions]));
        expect(keys).toEqual({
          [ownerKey]: ['shop:write', 'returns:no_bill'],
          [managerKey]: ['shop:read', 'shop:write', 'returns:no_bill'],
          [readKey]: ['shop:read'],
          [sellerKey]: ['shop:write'],
          [goneKey]: ['shop:write'],
          [revokedKey]: ['shop:write'],
          [expiredKey]: ['shop:write'],
        });

        // Run again (a redeploy): not one row changes.
        expect(await migrate(tx)).toEqual([0, 0, 0]);

        throw new Undo();
      },
      { timeout: 60_000, maxWait: 20_000 },
    );
    const ended = await run.then(
      () => 'kept',
      (err: unknown) => {
        if (err instanceof Undo) return 'rolled back';
        throw err;
      },
    );
    expect(ended).toBe('rolled back');
  });
});
