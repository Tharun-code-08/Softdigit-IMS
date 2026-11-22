import { describe, expect, it } from 'vitest';
import { resolvePreferredOrgId } from './cookie-consent';
import { listPlantSelection } from './shop-scope';
import type { AuthUser } from '@/store/authStore';

const user = (role: string, shopId: string | null) => ({ id: 'u', name: 'U', role, permissions: [], shopId }) as unknown as AuthUser;
const plants = ['hq', 'chennai', 'bengaluru'];
const listPlant = (u: AuthUser, chosen?: string) => {
  const s = listPlantSelection(u, chosen);
  return resolvePreferredOrgId(plants, s.lockedShopId, s.preferredShopId);
};

describe('listPlantSelection', () => {
  it('lets an owner with a home plant switch to another plant', () => {
    expect(listPlantSelection(user('OWNER', 'hq')).locked).toBe(false);
    expect(listPlant(user('OWNER', 'hq'), 'chennai')).toBe('chennai');
  });

  it("starts an owner on their home plant when they have not chosen one", () => {
    expect(listPlant(user('OWNER', 'hq'))).toBe('hq');
  });

  it('lets admins and managers with a home plant switch too', () => {
    expect(listPlant(user('ADMIN', 'hq'), 'bengaluru')).toBe('bengaluru');
    expect(listPlant(user('INVENTORY_MANAGER', 'hq'), 'chennai')).toBe('chennai');
    expect(listPlant(user('PURCHASE_MANAGER', 'hq'), 'chennai')).toBe('chennai');
  });

  it('keeps store-level roles on their own plant whatever was chosen', () => {
    for (const role of ['WAREHOUSE_STAFF', 'SALES', 'EMPLOYEE', 'VIEWER', 'SHOP_USER']) {
      expect(listPlantSelection(user(role, 'chennai')).locked).toBe(true);
      expect(listPlant(user(role, 'chennai'), 'hq')).toBe('chennai');
    }
  });

  it('uses the chosen plant for a company-wide user without a home plant', () => {
    expect(listPlant(user('OWNER', null), 'bengaluru')).toBe('bengaluru');
  });
});
