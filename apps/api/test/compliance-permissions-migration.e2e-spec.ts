import { HAS_EXPLICIT_DATABASE_URL, restoreExplicitEnv } from './helpers/e2e-env';
import { randomBytes, randomUUID } from 'crypto';
import { readFileSync } from 'fs';
import { join } from 'path';
import { type Prisma, PrismaClient, RoleName } from '@prisma/client';
import { rolePermissionsKey } from '../src/common/auth/role-permissions';
import { createPgAdapter } from '../src/prisma/pg-adapter';

const MIGRATION = join(__dirname, '..', 'prisma', 'migrations', '20270523000000_grant_compliance_permissions', 'migration.sql');

/** Ends the test's transaction without keeping anything it changed. */
class Undo extends Error {}

/**
 * Module partition: the migration that gives the Compliance permissions to whoever holds the Accounting permission
 * that opened the same pages, in the shared role lists, in companies' own role lists and in API keys. It is run here
 * the way `prisma migrate deploy` runs it, as the app's database role (no superuser, row security applies), inside a
 * transaction that is rolled back, so the database is left as it was.
 */
describe('Migration: Compliance permissions for holders of the Accounting ones (e2e)', () => {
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
    // The migration opens its own way to every company's rows, and closes it again when done.
    await unscoped(tx, false);
    const changed: number[] = [];
    for (const statement of statements()) {
      const rows = await tx.$executeRawUnsafe(statement);
      if (/^UPDATE\b/i.test(statement)) changed.push(rows);
    }
    await unscoped(tx, true);
    return changed;
  };

  it('adds the Compliance twin of each Accounting permission held, once, and nothing else', async () => {
    if (!enabled) return;
    expect(statements().map((s) => s.match(/^(SELECT set_config|UPDATE \w+)/)?.[0])).toEqual(['SELECT set_config', 'UPDATE roles', 'UPDATE system_settings', 'UPDATE api_keys', 'SELECT set_config']);
    const tag = randomUUID().slice(0, 8);
    const rolesBefore = await prisma.role.findMany({ orderBy: { name: 'asc' }, select: { name: true, permissions: true } });

    const run = prisma.$transaction(
      async (tx) => {
        await unscoped(tx, true);
        const company = await tx.company.create({ data: { companyCode: `CPM-${tag}`.toUpperCase(), companyName: `Compliance permissions migration ${tag}` } });
        const viewer = await tx.role.findFirstOrThrow({ where: { name: RoleName.VIEWER } });
        const maker = await tx.user.create({ data: { name: 'Key maker', email: `cpm-${tag}@e2e.local`, passwordHash: 'not-a-hash', roleId: viewer.id } });

        // Shared role lists as they were before the partition: all three, one twin already there, and none.
        await tx.role.update({ where: { name: RoleName.ACCOUNTANT }, data: { permissions: ['accounting:read', 'accounting:report', 'accounting:tax', 'product:read'] } });
        await tx.role.update({ where: { name: RoleName.SALES }, data: { permissions: ['accounting:read', 'compliance:read', 'accounting:tax'] } });
        await tx.role.update({ where: { name: RoleName.VIEWER }, data: { permissions: ['product:read'] } });

        // A company's own role lists, a setting under the same prefix that is not a set of lists, and another setting.
        const ownLists = await tx.systemSetting.create({
          data: {
            key: rolePermissionsKey(company.id),
            value: { ACCOUNTANT: ['accounting:read', 'accounting:tax'], SALES: ['accounting:report', 'compliance:report'], VIEWER: ['product:read'], ODD: 'not a list' },
          },
        });
        const notLists = await tx.systemSetting.create({ data: { key: rolePermissionsKey(randomUUID()), value: ['accounting:read'] } });
        const otherSetting = await tx.systemSetting.create({ data: { key: `cpm_other_${tag}`, value: { ACCOUNTANT: ['accounting:read'] } } });

        // API keys: an old key, one holding all three, one already done, and one without Accounting.
        const apiKey = (name: string, permissions: string[]) =>
          tx.apiKey.create({ data: { companyId: company.id, name, prefix: `sdk_${randomBytes(4).toString('hex')}`, keyHash: randomBytes(32).toString('hex'), permissions, createdById: maker.id } });
        const oldKey = await apiKey('old', ['accounting:report', 'product:read']);
        const fullKey = await apiKey('full', ['accounting:read', 'accounting:report', 'accounting:tax']);
        const doneKey = await apiKey('done', ['accounting:tax', 'compliance:write']);
        const otherKey = await apiKey('other', ['product:read']);

        const read = async () => ({
          roles: Object.fromEntries((await tx.role.findMany({ where: { name: { in: [RoleName.ACCOUNTANT, RoleName.SALES, RoleName.VIEWER] } }, select: { name: true, permissions: true } })).map((r) => [r.name, r.permissions])),
          settings: Object.fromEntries((await tx.systemSetting.findMany({ where: { id: { in: [ownLists.id, notLists.id, otherSetting.id] } }, select: { id: true, value: true, updatedAt: true } })).map((s) => [s.id, s])),
          keys: Object.fromEntries((await tx.apiKey.findMany({ where: { companyId: company.id }, select: { id: true, permissions: true } })).map((k) => [k.id, k.permissions])),
        });

        const first = await migrate(tx);
        // At least this test's rows: two role lists, one company's lists, two keys.
        expect(first).toHaveLength(3);
        expect([first[0] >= 2, first[1] >= 1, first[2] >= 2]).toEqual([true, true, true]);
        const after = await read();
        // The twins are added after what was there, in a fixed order; the Accounting permissions stay.
        expect(after.roles).toEqual({
          ACCOUNTANT: ['accounting:read', 'accounting:report', 'accounting:tax', 'product:read', 'compliance:read', 'compliance:report', 'compliance:write'],
          SALES: ['accounting:read', 'compliance:read', 'accounting:tax', 'compliance:write'],
          VIEWER: ['product:read'],
        });
        expect(after.settings[ownLists.id].value).toEqual({
          ACCOUNTANT: ['accounting:read', 'accounting:tax', 'compliance:read', 'compliance:write'],
          SALES: ['accounting:report', 'compliance:report'],
          VIEWER: ['product:read'],
          ODD: 'not a list',
        });
        expect(after.settings[notLists.id].value).toEqual(['accounting:read']);
        expect(after.settings[otherSetting.id].value).toEqual({ ACCOUNTANT: ['accounting:read'] });
        expect(after.keys).toEqual({
          [oldKey.id]: ['accounting:report', 'product:read', 'compliance:report'],
          [fullKey.id]: ['accounting:read', 'accounting:report', 'accounting:tax', 'compliance:read', 'compliance:report', 'compliance:write'],
          [doneKey.id]: ['accounting:tax', 'compliance:write'],
          [otherKey.id]: ['product:read'],
        });

        // Run again (a redeploy, or a restore replayed): not one row changes.
        expect(await migrate(tx)).toEqual([0, 0, 0]);
        expect(await read()).toEqual(after);

        throw new Undo();
      },
      { timeout: 60_000, maxWait: 20_000 },
    );
    // A failed check inside is reported as itself; only the deliberate ending counts as rolled back.
    const ended = await run.then(
      () => 'kept',
      (err: unknown) => {
        if (err instanceof Undo) return 'rolled back';
        throw err;
      },
    );
    expect(ended).toBe('rolled back');

    // Rolled back: the shared role lists are as they were, and the fixture rows are gone.
    expect(await prisma.role.findMany({ orderBy: { name: 'asc' }, select: { name: true, permissions: true } })).toEqual(rolesBefore);
    expect(await prisma.systemSetting.count({ where: { key: `cpm_other_${tag}` } })).toBe(0);
  });
});
