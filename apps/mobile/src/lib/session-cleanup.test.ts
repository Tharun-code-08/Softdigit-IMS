import { beforeEach, describe, expect, it, vi } from 'vitest';

vi.mock('@/lib/secure-storage', () => ({ clearSession: vi.fn() }));
const h = vi.hoisted(() => ({ clearQueryCache: vi.fn(async () => undefined), loadShop: vi.fn(async () => undefined) }));
vi.mock('@/lib/query-client', () => ({ clearQueryCache: h.clearQueryCache }));
vi.mock('@/lib/working-shop-storage', () => ({ loadWorkingShop: h.loadShop }));

import { clearLocalSession, moveToCompany } from './session-cleanup';
import { useAccessStore } from '@/store/accessStore';
import { useSupportStore } from '@/store/supportStore';
import { useWorkingShopStore } from '@/store/workingShopStore';

describe('signing out on the phone', () => {
  it("drops the support chat draft and unsent messages, so the next person never sees them", async () => {
    useSupportStore.setState({ draft: 'My card was charged twice', pending: [{ clientKey: 'k1', body: 'Hello?', state: 'failed' }], wantPerson: true });
    await clearLocalSession();
    expect(useSupportStore.getState()).toMatchObject({ draft: '', pending: [], wantPerson: false });
  });

  it('forgets the shop that somebody worked in', async () => {
    useWorkingShopStore.getState().set('A:u1', { shopId: 'town', across: false });
    await clearLocalSession();
    expect(useWorkingShopStore.getState()).toMatchObject({ owner: null, choice: null });
  });
});

describe('going on in another company', () => {
  const user = { id: 'u1', email: null, name: 'Ravi', role: 'ADMIN', shopId: null, permissions: [], companyId: 'B' };
  beforeEach(() => vi.clearAllMocks());

  it('reads its shop, takes away what is of the one before, and only then opens', async () => {
    const order: string[] = [];
    h.loadShop.mockImplementationOnce(async () => void order.push('shop'));
    h.clearQueryCache.mockImplementationOnce(async () => void order.push('cleared'));
    useSupportStore.setState({ draft: 'About company A' });
    useAccessStore.getState().markReadOnly();
    useAccessStore.getState().markStaffOnly('A');
    const open = () => {
      order.push('open');
      expect(useSupportStore.getState().draft).toBe('');
      expect(useAccessStore.getState()).toMatchObject({ readOnlySince: null, staffCompanyId: null });
    };
    expect(await moveToCompany(user, open)).toBe(true);
    expect(order).toEqual(['shop', 'cleared', 'open']);
  });

  it('changes nothing when somebody else is signed in by then', async () => {
    const open = vi.fn();
    expect(await moveToCompany(user, open, () => false)).toBe(false);
    expect(open).not.toHaveBeenCalled();
    expect(h.clearQueryCache).not.toHaveBeenCalled();
  });
});
