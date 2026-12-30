import { describe, expect, it } from 'vitest';
import { PERMISSION_MATRIX, PERMISSION_OPTIONS, PERMISSION_TITLES } from './system-roles';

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
