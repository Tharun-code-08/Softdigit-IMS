import { readFileSync } from 'fs';
import { join } from 'path';
import { SYSTEM_PERMISSIONS, holdsPermission, isSystemPermission } from './permission-catalog';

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
});
