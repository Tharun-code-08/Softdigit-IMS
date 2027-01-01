import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { describe, expect, it } from 'vitest';
import { assignableRolesForActor, PERMISSION_MATRIX, PERMISSION_OPTIONS, PERMISSION_TITLES, rolesForTemplate, SYSTEM_ROLE_ORDER, SYSTEM_ROLES } from './system-roles';

describe('permission titles (B1.4)', () => {
  it('names the credit-limit override permission Credit controller', () => {
    expect(PERMISSION_TITLES['accounting:approve']).toMatch(/^Credit controller/);
  });

  it('names each CRM right in plain words, and gives Sales a part of the leads', () => {
    const rights = PERMISSION_OPTIONS.filter((perm) => perm.startsWith('crm_'));
    expect(rights).toEqual(['crm_lead:read', 'crm_lead:write', 'crm_lead:manage', 'crm_lead:company', 'crm_lead:convert', 'crm_lead:quote', 'crm_lead:import', 'crm_lead:export', 'crm_config:write']);
    for (const perm of rights) expect(PERMISSION_TITLES[perm]).toBeTruthy();
    expect(PERMISSION_MATRIX.find((row) => row.id === 'crm_leads')?.levels).toMatchObject({ OWNER: 'full', ADMIN: 'full', SALES: 'partial', INVENTORY_MANAGER: 'none' });
  });

  it('only titles permissions that exist', () => {
    for (const perm of Object.keys(PERMISSION_TITLES)) expect(PERMISSION_OPTIONS).toContain(perm);
  });
});

describe('advanced editor', () => {
  it('offers every permission the server knows, each with a plain name', () => {
    const source = readFileSync(resolve(process.cwd(), '../api/src/common/auth/permission-catalog.ts'), 'utf8');
    const block = /export const SYSTEM_PERMISSIONS = \[([\s\S]*?)\] as const/.exec(source)?.[1] ?? '';
    const known = [...block.matchAll(/^\s*'([^']+)'/gm)].map((match) => match[1]);
    expect(known.length).toBeGreaterThan(50);
    expect([...PERMISSION_OPTIONS].sort()).toEqual([...known].sort());
    expect(PERMISSION_OPTIONS.filter((permission) => !PERMISSION_TITLES[permission])).toEqual([]);
  });
});

describe('Supervisor role', () => {
  it('is offered to a guest house and nobody else', () => {
    expect(rolesForTemplate(true)).toContain('SUPERVISOR');
    expect(rolesForTemplate(false)).not.toContain('SUPERVISOR');
    expect(assignableRolesForActor('ADMIN', true)).toContain('SUPERVISOR');
    expect(assignableRolesForActor('OWNER')).not.toContain('SUPERVISOR');
    expect(SYSTEM_ROLES.map((role) => role.name).sort()).toEqual([...SYSTEM_ROLE_ORDER].sort());
  });

  it('shows no sales in the matrix', () => {
    const levels = Object.fromEntries(PERMISSION_MATRIX.map((row) => [row.id, row.levels.SUPERVISOR]));
    expect(levels).toMatchObject({ sales_bills: 'none', reports: 'none', accounting: 'none', approve_po: 'none', receive_stock: 'full' });
  });
});
