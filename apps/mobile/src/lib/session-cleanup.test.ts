import { beforeEach, describe, expect, it, vi } from 'vitest';

const h = vi.hoisted(() => ({ clearSession: vi.fn(async () => undefined), forgetKey: vi.fn(async (): Promise<void> => undefined), clearQueryCache: vi.fn(async () => undefined), forgetWorkCopy: vi.fn(async () => undefined), invalidateQueries: vi.fn(async () => undefined), loadShop: vi.fn(async () => undefined) }));
vi.mock('@/lib/secure-storage', () => ({ clearSession: h.clearSession }));
vi.mock('@/lib/query-client', () => ({ clearQueryCache: h.clearQueryCache, forgetWorkCopy: h.forgetWorkCopy, queryClient: { invalidateQueries: h.invalidateQueries } }));
// The real one: lib/auth/restore-key.test.ts.
vi.mock('@/lib/auth/restore-key-marks', () => ({ forgetRestoreKey: h.forgetKey }));
vi.mock('@/lib/working-shop-storage', () => ({ loadWorkingShop: h.loadShop }));

import { clearLocalSession, moveToCompany, readAllAnew } from './session-cleanup';
import { useAccessStore } from '@/store/accessStore';
import { useRestoreStore } from '@/store/restoreStore';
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
    expect(useWorkingShopStore.getState().choices).toEqual({});
  });

  it('leaves no key with which they would come back, and no word of one', async () => {
    useRestoreStore.setState({ isUnreached: true, isFound: true, cameBack: 'u1' });
    h.clearSession.mockClear();
    let noted: () => void = () => undefined;
    h.forgetKey.mockClear().mockImplementationOnce(() => new Promise<void>((resolve) => { noted = resolve; }));
    const out = clearLocalSession();
    await new Promise((resolve) => setTimeout(resolve, 5));
    // The app can be closed at any moment: with the session gone and no mark, the key would open it again.
    expect(h.clearSession).not.toHaveBeenCalled();
    noted();
    await out;
    expect([h.forgetKey.mock.calls.length, h.clearSession.mock.calls.length]).toEqual([1, 1]);
    expect(useRestoreStore.getState()).toMatchObject({ isUnreached: false, isFound: false, cameBack: null });
  });
});

it('forgets the work copy when the person may do other things than before, and reads everything anew', () => {
  readAllAnew();
  expect([h.forgetWorkCopy.mock.calls.length, h.invalidateQueries.mock.calls.length]).toEqual([1, 1]);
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
