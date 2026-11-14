import { afterEach, describe, expect, it, vi } from 'vitest';
import { api } from './api';
import { authApi } from './platform-api';

afterEach(() => vi.restoreAllMocks());

const admin = { id: 'a1', email: 'ops@example.com', name: 'Ops', role: 'ADMIN', isPlatformAdmin: true };

describe('admin sign-in result', () => {
  it('asks an admin without two-step verification to finish setup in the main app', async () => {
    vi.spyOn(api, 'post').mockResolvedValue({ data: { success: true, data: { accessToken: 'tok', user: { ...admin, onboardingStage: 'SECURITY' } } } });
    await expect(authApi.login('ops@example.com', 'secret')).resolves.toEqual({ kind: 'mfa-setup' });
  });

  it('opens a session for an admin who has finished onboarding', async () => {
    vi.spyOn(api, 'post').mockResolvedValue({ data: { success: true, data: { accessToken: 'tok', user: { ...admin, onboardingStage: 'DONE' } } } });
    await expect(authApi.login('ops@example.com', 'secret')).resolves.toEqual(expect.objectContaining({ kind: 'session', accessToken: 'tok' }));
  });
});
