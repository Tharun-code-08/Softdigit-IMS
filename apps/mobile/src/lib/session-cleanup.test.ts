import { describe, expect, it, vi } from 'vitest';

vi.mock('@/lib/secure-storage', () => ({ clearSession: vi.fn() }));
vi.mock('@/lib/query-client', () => ({ clearQueryCache: vi.fn() }));

import { clearLocalSession } from './session-cleanup';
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
