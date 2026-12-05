import { afterEach, describe, expect, it, vi } from 'vitest';
import { api } from './api';
import { authApi } from './platform-api';

afterEach(() => {
  vi.restoreAllMocks();
  document.cookie = 'csrf_token=; expires=Thu, 01 Jan 1970 00:00:00 GMT; path=/';
});

const admin = { id: 'a1', email: 'ops@example.com', name: 'Ops', role: 'ADMIN', isPlatformAdmin: true };

describe('session pickup', () => {
  it('opens nothing for an admin whose session is still at two-step setup', async () => {
    document.cookie = 'csrf_token=c; path=/';
    vi.spyOn(api, 'post').mockResolvedValue({ data: { success: true, data: { accessToken: 'tok', user: { ...admin, onboardingStage: 'SECURITY' } } } });
    await expect(authApi.resumeSession()).resolves.toBeNull();
  });

  it('opens a session for an admin who has finished onboarding', async () => {
    document.cookie = 'csrf_token=c; path=/';
    vi.spyOn(api, 'post').mockResolvedValue({ data: { success: true, data: { accessToken: 'tok', user: { ...admin, onboardingStage: 'DONE' } } } });
    await expect(authApi.resumeSession()).resolves.toEqual(expect.objectContaining({ accessToken: 'tok' }));
  });
});
