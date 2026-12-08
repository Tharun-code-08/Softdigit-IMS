import { readFileSync } from 'fs';
import { join } from 'path';
import { COMPLIANCE_TWIN_OF, SYSTEM_PERMISSIONS, holdsPermission, isSystemPermission, withComplianceTwins } from './permission-catalog';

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
    const sql = readFileSync(join(__dirname, '..', '..', '..', 'prisma', 'migrations', '20270523000000_grant_compliance_permissions', 'migration.sql'), 'utf8');
    for (const [accounting, compliance] of Object.entries(COMPLIANCE_TWIN_OF)) {
      // The same pair is written out once per table the migration updates: roles, company role lists and API keys.
      expect(sql.split(`('${accounting}', '${compliance}')`).length - 1).toBe(3);
    }
  });
});
