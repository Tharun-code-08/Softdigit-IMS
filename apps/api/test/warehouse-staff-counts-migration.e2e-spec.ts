import { HAS_EXPLICIT_DATABASE_URL, restoreExplicitEnv } from './helpers/e2e-env';
import { randomUUID } from 'crypto';
import { readFileSync } from 'fs';
import { join } from 'path';
import { type Prisma, PrismaClient, RoleName } from '@prisma/client';
import { rolePermissionsKey } from '../src/common/auth/role-permissions';
import { createPgAdapter } from '../src/prisma/pg-adapter';

const MIGRATION = join(__dirname, '..', 'prisma', 'migrations', '20270826002700_warehouse_staff_counts', 'migration.sql');

/** Ends the test's transaction without keeping anything it changed. */
class Undo extends Error {}

/** The migration that lets Warehouse staff count stock and ask for goods, run as written, in a transaction that is rolled back. */
describe('Migration: Warehouse staff count stock and ask for goods (e2e)', () => {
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

  const unscoped = (tx: Prisma.TransactionClient, on: boolean) => tx.$executeRaw`SELECT set_config('app.allow_unscoped_access', ${on ? 'true' : 'false'}, true)`;

  /** Runs the migration; returns the rows each of its UPDATEs changed: roles, company role lists. */
  const migrate = async (tx: Prisma.TransactionClient) => {
    const statements = readFileSync(MIGRATION, 'utf8')
      .split(/\r?\n/)
      .filter((line) => !line.trimStart().startsWith('--'))
      .join('\n')
      .split(/;\s*(?:\n|$)/)
      .map((statement) => statement.trim())
      .filter(Boolean);
    await unscoped(tx, false);
    const changed: number[] = [];
    for (const statement of statements) {
      const rows = await tx.$executeRawUnsafe(statement);
      if (/^UPDATE\b/i.test(statement)) changed.push(rows);
    }
    await unscoped(tx, true);
    return changed;
  };

  it('reaches the shared list and the companies’ own lists that still move stock, once', async () => {
    if (!HAS_EXPLICIT_DATABASE_URL) return;
    const tag = randomUUID().slice(0, 8);
    const run = prisma.$transaction(
      async (tx) => {
        await unscoped(tx, true);
        // As the live database is before it.
        await tx.role.update({ where: { name: RoleName.WAREHOUSE_STAFF }, data: { permissions: ['shop:read', 'goods_receipt:create'] } });
        await tx.role.update({ where: { name: RoleName.SALES }, data: { permissions: ['shop:read', 'goods_issue:create'] } });
        const list = async (name: RoleName) => (await tx.role.findUniqueOrThrow({ where: { name } })).permissions;
        const company = async (who: string, value: Prisma.InputJsonObject) => {
          const { id } = await tx.company.create({ data: { companyCode: `WSC-${who}-${tag}`.toUpperCase(), companyName: `Warehouse counts ${who} ${tag}` } });
          return (await tx.systemSetting.create({ data: { key: rolePermissionsKey(id), value } })).id;
        };
        const receives = await company('a', { WAREHOUSE_STAFF: ['goods_receipt:create', 'stock_count:write'], SALES: ['goods_issue:create'] });
        const issues = await company('b', { WAREHOUSE_STAFF: ['goods_issue:create'] });
        const reads = await company('c', { WAREHOUSE_STAFF: ['shop:read', 'goods_receipt:read'] });
        const odd = await company('d', { WAREHOUSE_STAFF: 'not a list', SALES: [] });
        const own = async (id: string) => (await tx.systemSetting.findUniqueOrThrow({ where: { id } })).value;

        await migrate(tx);

        expect(await list(RoleName.WAREHOUSE_STAFF)).toEqual(['shop:read', 'goods_receipt:create', 'material_request:write', 'stock_count:write']);
        expect(await list(RoleName.SALES)).toEqual(['shop:read', 'goods_issue:create']);
        expect(await own(receives)).toEqual({ WAREHOUSE_STAFF: ['goods_receipt:create', 'stock_count:write', 'material_request:write'], SALES: ['goods_issue:create'] });
        expect(await own(issues)).toEqual({ WAREHOUSE_STAFF: ['goods_issue:create', 'material_request:write', 'stock_count:write'] });
        expect(await own(reads)).toEqual({ WAREHOUSE_STAFF: ['shop:read', 'goods_receipt:read'] });
        expect(await own(odd)).toEqual({ WAREHOUSE_STAFF: 'not a list', SALES: [] });

        // Run again (a redeploy): not one row changes.
        expect(await migrate(tx)).toEqual([0, 0]);
        throw new Undo();
      },
      { timeout: 60_000, maxWait: 20_000 },
    );
    await expect(run).rejects.toBeInstanceOf(Undo);
  });
});
