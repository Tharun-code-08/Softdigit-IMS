import { describe, expect, it } from 'vitest';
import type { AuthUser } from '@/store/authStore';
import { hasOtherRights, ownerOf } from './session-rules';

const ravi: AuthUser = { id: 'u1', email: null, name: 'Ravi', role: 'SALES', shopId: 'main', homeShopId: 'main', permissions: ['a', 'b'], companyId: 'A', shops: [{ id: 'main', shopNumber: '1', shopName: 'Main' }, { id: 'town', shopNumber: '2', shopName: 'Town' }] };

describe('whose session it is', () => {
  it('tells persons and companies apart, and nobody from everybody', () => {
    expect(new Set([ownerOf(ravi), ownerOf({ ...ravi, companyId: 'B' }), ownerOf({ ...ravi, id: 'u2' }), ownerOf({ ...ravi, companyId: null }), ownerOf(null)]).size).toBe(5);
    const promoted: AuthUser = { ...ravi, role: 'OWNER' };
    expect(ownerOf(promoted)).toBe(ownerOf(ravi));
  });
});

describe('what a renewal has changed', () => {
  it('is nothing when only the order differs, or what gives no right', () => {
    const renamed: AuthUser = { ...ravi, name: 'Ravi K', permissions: ['b', 'a'], shops: [...(ravi.shops ?? [])].reverse() };
    expect(hasOtherRights(ravi, renamed)).toBe(false);
  });

  it.each([
    ['the role', { role: 'STAFF' }],
    ['the HR mark', { isHr: true }],
    ['a permission', { permissions: ['a'] }],
    ['the home shop', { homeShopId: 'town' }],
    ['a shop', { shops: [] }],
  ])('counts %s', (_what, change) => {
    expect(hasOtherRights(ravi, { ...ravi, ...change })).toBe(true);
  });
});
