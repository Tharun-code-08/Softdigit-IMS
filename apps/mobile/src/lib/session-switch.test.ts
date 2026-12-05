import { beforeEach, describe, expect, it, vi } from 'vitest';

const h = vi.hoisted(() => ({ post: vi.fn(), queue: [] as Array<{ owner: string; state: string }>, clearQueryCache: vi.fn(), saveSession: vi.fn(), remember: vi.fn(), setPending: vi.fn(), clearChat: vi.fn() }));

vi.mock('@/api/client', () => ({
  api: { post: h.post },
  applyAccessToken: vi.fn(),
  refreshSessionOnce: vi.fn(),
  extractMobileAuthPayload: (payload: { accessToken: string; refreshToken: string; user: unknown }) => payload,
}));
vi.mock('@/lib/secure-storage', () => ({ clearSession: vi.fn(), loadSession: vi.fn(), saveSession: h.saveSession }));
vi.mock('@/lib/session-cleanup', () => ({ clearLocalSession: vi.fn(), clearWorkspaceChat: h.clearChat }));
vi.mock('@/lib/query-client', () => ({ clearQueryCache: h.clearQueryCache }));
vi.mock('@/lib/warehouse-queue', () => ({ warehouseQueue: { list: async () => h.queue } }));
vi.mock('@/lib/auth/legacy-cleanup', () => ({ cleanUpLegacySignIn: vi.fn() }));
vi.mock('@/lib/auth/app-lock', () => ({ initAppLock: vi.fn() }));
vi.mock('@/lib/auth/device-token', () => ({ deviceTokenHeaders: async () => ({}), setDeviceToken: vi.fn() }));
vi.mock('@/lib/device-info', () => ({ unregisterCurrentDevice: vi.fn() }));
vi.mock('@/lib/mfa', () => ({ extractMfaChallenge: () => null }));
vi.mock('@/lib/auth/step-up', () => ({ clearStepUp: vi.fn(), registerStepUpKey: vi.fn() }));
vi.mock('@/lib/auth/workspace-choice', () => ({ setPhoneWorkspace: h.remember, useWorkspaceChoice: { getState: () => ({ setPending: h.setPending }) } }));

import { switchWorkspace } from './session';
import { useAuthStore } from '@/store/authStore';

const user = { id: 'u1', email: 'r@example.com', name: 'Ravi', role: 'ADMIN', shopId: 'shop-a', permissions: [], companyId: 'A' };

describe('Switching workspace on the phone', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    h.queue = [];
    useAuthStore.getState().setSession('access', 'refresh-1', user);
  });

  it('switches with the refresh token, drops the old cache and keeps the new session', async () => {
    h.post.mockResolvedValue({ data: { accessToken: 'access-b', refreshToken: 'refresh-2', user: { ...user, companyId: 'B', role: 'SALES' } } });
    await switchWorkspace('B');
    expect(h.post).toHaveBeenCalledWith('/auth/mobile/workspaces/switch', { companyId: 'B', refreshToken: 'refresh-1' });
    expect(h.clearQueryCache).toHaveBeenCalled();
    // The support chat draft and unsent messages belong to the old workspace's conversation.
    expect(h.clearChat).toHaveBeenCalledTimes(1);
    expect(useAuthStore.getState()).toMatchObject({ accessToken: 'access-b', refreshToken: 'refresh-2', user: { companyId: 'B', role: 'SALES' } });
    expect(h.saveSession).toHaveBeenCalledWith('access-b', 'refresh-2', expect.stringContaining('"companyId":"B"'));
    // A switch is not a fresh sign-in, and the next sign-in on this phone opens B (P7).
    expect(h.setPending).toHaveBeenCalledWith(false);
    expect(h.remember).toHaveBeenCalledWith('u1', 'B');
  });

  it('refuses while this person has documents not sent yet', async () => {
    h.queue = [{ owner: 'u1:shop-a', state: 'pending' }, { owner: 'u1:shop-a', state: 'conflict' }, { owner: 'u1:shop-a', state: 'done' }];
    await expect(switchWorkspace('B')).rejects.toThrow('2 documents not sent yet');
    expect(h.post).not.toHaveBeenCalled();
    expect(h.clearChat).not.toHaveBeenCalled();
  });

  it("another person's leftovers on a shared phone do not block", async () => {
    h.queue = [{ owner: 'u2:shop-x', state: 'pending' }];
    h.post.mockResolvedValue({ data: { accessToken: 'a', refreshToken: 'r', user } });
    await expect(switchWorkspace('B')).resolves.toBeUndefined();
  });
});
