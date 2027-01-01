import { readFileSync } from 'fs';
import { join } from 'path';
import { COMPLIANCE_TWIN_OF, NARROW_STOCK_PERMISSIONS, SYSTEM_PERMISSIONS, holdsPermission, isSystemPermission, withComplianceTwins } from './permission-catalog';

describe('system permission catalog', () => {
  it('matches the permissions the seed grants', () => {
    const seed = readFileSync(join(__dirname, '..', '..', '..', 'prisma', 'seed.ts'), 'utf8');
    const listOf = (name: string): string[] => {
      const block = new RegExp(`const ${name} = \\[([\\s\\S]*?)\\];`).exec(seed)?.[1] ?? '';
      // Expand spreads of other lists in the seed (e.g. ...ACCOUNTING_PERMISSIONS).
      const spread = [...block.matchAll(/\.\.\.([A-Z_]+)/g)].flatMap((m) => listOf(m[1]));
      return [...block.matchAll(/'([^']+)'/g)].map((m) => m[1]).concat(spread);
    };
    const seeded = listOf('ALL_PERMISSIONS');
    expect(seeded).toEqual(expect.arrayContaining(['accounting:read', 'product:read']));
    expect(seeded.length).toBeGreaterThan(0);
    expect([...SYSTEM_PERMISSIONS].sort()).toEqual([...seeded].sort());
  });

  it('gives the narrow stock permissions to the same holders in the catalog, the seed and the migration', () => {
    const prisma = join(__dirname, '..', '..', '..', 'prisma');
    const seed = readFileSync(join(prisma, 'seed.ts'), 'utf8');
    const sql = readFileSync(join(prisma, 'migrations', '20270825000100_supervisor_role', 'migration.sql'), 'utf8');
    for (const [narrow, wider] of Object.entries(NARROW_STOCK_PERMISSIONS)) {
      const list = wider.map((permission) => `'${permission}'`).join(', ');
      expect([narrow, ...wider].every(isSystemPermission)).toBe(true);
      expect(seed).toContain(`['${narrow}', [${list}]]`);
      // Once for the shared role lists and once for the companies' own.
      expect(sql.split(`('${narrow}', ARRAY[${list}])`).length - 1).toBe(2);
    }
  });

  it('lets Warehouse staff count and ask for goods in the seed as in the migration, without changing stores', () => {
    const prisma = join(__dirname, '..', '..', '..', 'prisma');
    const seed = readFileSync(join(prisma, 'seed.ts'), 'utf8');
    const sql = readFileSync(join(prisma, 'migrations', '20270826002700_warehouse_staff_counts', 'migration.sql'), 'utf8');
    const list = /const WAREHOUSE_STAFF_PERMISSIONS = \[([\s\S]*?)\];/.exec(seed)?.[1] ?? '';
    for (const permission of ['stock_count:write', 'material_request:write']) {
      expect(isSystemPermission(permission)).toBe(true);
      expect(list).toContain(`'${permission}'`);
    }
    expect(list).not.toContain("'shop:write'");
    // Once for the shared role list and once for the companies' own.
    expect(sql.split("(VALUES ('stock_count:write'), ('material_request:write'))").length - 1).toBe(2);
  });

  it('recognises catalogued permissions only', () => {
    expect(isSystemPermission('product:read')).toBe(true);
    expect(isSystemPermission('product:delete')).toBe(false);
    expect(isSystemPermission('*')).toBe(false);
  });

  it('honours the wildcard', () => {
    expect(holdsPermission(['*'], 'product:read')).toBe(true);
    expect(holdsPermission(new Set(['product:read']), 'product:read')).toBe(true);
    expect(holdsPermission([], 'product:read')).toBe(false);
  });

  it('counts an accounting permission as its compliance twin', () => {
    expect(withComplianceTwins(['accounting:read', 'shop:read'])).toEqual(['accounting:read', 'shop:read', 'compliance:read']);
    expect(withComplianceTwins(['accounting:tax', 'accounting:report'])).toEqual(['accounting:tax', 'accounting:report', 'compliance:write', 'compliance:report']);
    // Nothing is added twice, and a list without accounting permissions comes back as it was.
    expect(withComplianceTwins(['accounting:read', 'compliance:read'])).toEqual(['accounting:read', 'compliance:read']);
    expect(withComplianceTwins(['shop:read'])).toEqual(['shop:read']);
    // The other way round does not hold: compliance alone never opens the books.
    expect(withComplianceTwins(['compliance:read', 'compliance:write'])).toEqual(['compliance:read', 'compliance:write']);
  });

  it('names a real permission on both sides of every twin, and matches the grant migration', () => {
    for (const [accounting, compliance] of Object.entries(COMPLIANCE_TWIN_OF)) {
      expect(isSystemPermission(accounting)).toBe(true);
      expect(isSystemPermission(compliance)).toBe(true);
    }
    const sql = readFileSync(join(__dirname, '..', '..', '..', 'prisma', 'migrations', '20270531000000_grant_compliance_permissions', 'migration.sql'), 'utf8');
    for (const [accounting, compliance] of Object.entries(COMPLIANCE_TWIN_OF)) {
      // The same pair is written out once per table the migration updates: roles, company role lists and API keys.
      expect(sql.split(`('${accounting}', '${compliance}')`).length - 1).toBe(3);
    }
  });
});
