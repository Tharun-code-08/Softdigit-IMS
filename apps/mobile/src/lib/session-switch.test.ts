import { beforeEach, describe, expect, it, vi } from 'vitest';

const h = vi.hoisted(() => ({ post: vi.fn(), clearQueryCache: vi.fn(), saveSession: vi.fn(), remember: vi.fn(), setPending: vi.fn(), loadShop: vi.fn(), forgetKey: vi.fn() }));

vi.mock('@/api/client', () => ({
  api: { post: h.post },
  applyAccessToken: vi.fn(),
  refreshSessionOnce: vi.fn(),
  // Its order with the renewals: lib/session-start.test.ts.
  withRenewalToken: (send: (refreshToken: string) => Promise<void>) => send('refresh-1'),
  extractMobileAuthPayload: (payload: { accessToken: string; refreshToken: string; user: unknown }) => payload,
}));
vi.mock('@/lib/secure-storage', () => ({ clearSession: vi.fn(), loadSession: vi.fn(), saveSession: h.saveSession }));
vi.mock('@/lib/query-client', () => ({ clearQueryCache: h.clearQueryCache }));
vi.mock('@/lib/auth/legacy-cleanup', () => ({ cleanUpLegacySignIn: vi.fn(), clearEmailHint: vi.fn() }));
vi.mock('@/lib/auth/sign-out-data', () => ({ removePersonalData: vi.fn() }));
vi.mock('@/lib/working-shop-storage', () => ({ loadWorkingShop: h.loadShop }));
vi.mock('@/lib/auth/app-lock', () => ({ initAppLock: vi.fn() }));
vi.mock('@/lib/auth/device-token', () => ({ deviceTokenHeaders: async () => ({}), setDeviceToken: vi.fn() }));
vi.mock('@/lib/device-info', () => ({ unregisterCurrentDevice: vi.fn() }));
vi.mock('@/lib/mfa', () => ({ extractMfaChallenge: () => null }));
vi.mock('@/lib/auth/restore-key', () => ({ hasCarriedKey: vi.fn(), signInWithKey: vi.fn() }));
vi.mock('@/lib/auth/restore-key-marks', () => ({ forgetRestoreKey: h.forgetKey }));
vi.mock('@/lib/auth/step-up', () => ({ clearStepUp: vi.fn(), registerStepUpKey: vi.fn() }));
vi.mock('@/lib/auth/workspace-choice', () => ({ setPhoneWorkspace: h.remember, useWorkspaceChoice: { getState: () => ({ setPending: h.setPending }) } }));

import { switchWorkspace } from './session';
import { useAccessStore } from '@/store/accessStore';
import { useAuthStore } from '@/store/authStore';
import { useLockStore } from '@/store/lockStore';
import { useSupportStore } from '@/store/supportStore';

const user = { id: 'u1', email: 'r@example.com', name: 'Ravi', role: 'ADMIN', shopId: 'shop-a', permissions: [], companyId: 'A' };

describe('Switching workspace on the phone', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    useAuthStore.getState().setSession('access', 'refresh-1', user);
  });

  it('switches with the refresh token, drops the old cache and keeps the new session', async () => {
    h.post.mockResolvedValue({ data: { accessToken: 'access-b', refreshToken: 'refresh-2', user: { ...user, companyId: 'B', role: 'SALES' } } });
    useSupportStore.setState({ draft: 'About company A' });
    await switchWorkspace('B');
    expect(h.post).toHaveBeenCalledWith('/auth/mobile/workspaces/switch', { companyId: 'B', refreshToken: 'refresh-1' });
    expect(h.clearQueryCache).toHaveBeenCalled();
    // The support chat draft and unsent messages belong to the old workspace's conversation.
    expect(useSupportStore.getState().draft).toBe('');
    expect(useAuthStore.getState()).toMatchObject({ accessToken: 'access-b', refreshToken: 'refresh-2', user: { companyId: 'B', role: 'SALES' } });
    expect(h.saveSession).toHaveBeenCalledWith('access-b', 'refresh-2', expect.stringContaining('"companyId":"B"'));
    // A switch is not a fresh sign-in, and the next sign-in on this phone opens B (P7).
    expect(h.setPending).toHaveBeenCalledWith(false);
    expect(h.remember).toHaveBeenCalledWith('u1', 'B');
    // The key of this sign-in goes on.
    expect(h.forgetKey).not.toHaveBeenCalled();
  });

  it('does not carry "plan ended" to the other company', async () => {
    useAccessStore.getState().markReadOnly();
    h.post.mockResolvedValue({ data: { accessToken: 'a', refreshToken: 'r', user: { ...user, companyId: 'B' } } });
    await switchWorkspace('B');
    expect(useAccessStore.getState().readOnlySince).toBeNull();
  });

  it('takes the HR mark of the other company, and leaves the one of this', async () => {
    h.post.mockResolvedValue({ data: { accessToken: 'a', refreshToken: 'r', user: { ...user, companyId: 'B', role: 'STAFF', isHr: true } } });
    await switchWorkspace('B');
    expect(useAuthStore.getState().user?.isHr).toBe(true);
    expect(h.saveSession).toHaveBeenCalledWith('a', 'r', expect.stringContaining('"isHr":true'));

    h.post.mockResolvedValue({ data: { accessToken: 'b', refreshToken: 'r', user } });
    await switchWorkspace('A');
    expect(useAuthStore.getState().user?.isHr).toBeUndefined();
  });

  it('has the shop of the other company before its pages ask for anything', async () => {
    h.post.mockResolvedValue({ data: { accessToken: 'a', refreshToken: 'r', user: { ...user, companyId: 'B' } } });
    h.loadShop.mockImplementationOnce(async () => expect(useAuthStore.getState().user?.companyId).toBe('A'));
    await switchWorkspace('B');
    expect(h.loadShop).toHaveBeenCalledWith(expect.objectContaining({ id: 'u1', companyId: 'B' }));
    expect(useAuthStore.getState().user?.companyId).toBe('B');
  });

  it('never opens the app lock', async () => {
    useLockStore.setState({ locked: true, canLock: true });
    h.post.mockResolvedValue({ data: { accessToken: 'a', refreshToken: 'r', user: { ...user, companyId: 'B' } } });
    await switchWorkspace('B');
    expect(useLockStore.getState().locked).toBe(true);
  });
});
