import { describe, expect, it, vi } from 'vitest';

vi.mock('@/lib/secure-storage', () => ({ clearSession: vi.fn() }));
vi.mock('@/lib/query-client', () => ({ clearQueryCache: vi.fn() }));

import { clearLocalSession } from './session-cleanup';
import { useSupportStore } from '@/store/supportStore';

describe('signing out on the phone', () => {
  it("drops the support chat draft and unsent messages, so the next person never sees them", async () => {
    useSupportStore.setState({ draft: 'My card was charged twice', pending: [{ clientKey: 'k1', body: 'Hello?', state: 'failed' }], wantPerson: true });
    await clearLocalSession();
    expect(useSupportStore.getState()).toMatchObject({ draft: '', pending: [], wantPerson: false });
  });
});
