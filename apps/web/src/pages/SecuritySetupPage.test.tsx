import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { cleanup, render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { MemoryRouter, Route, Routes } from 'react-router-dom';
import { SecuritySetupPage } from './SecuritySetupPage';
import { api } from '@/api/client';
import { useAuthStore, type AuthUser } from '@/store/authStore';

vi.mock('@/api/client', () => ({ api: { get: vi.fn(), post: vi.fn() }, applyAccessToken: vi.fn() }));

const owner: AuthUser = { id: 'u1', email: 'owner@example.com', name: 'Owner', role: 'OWNER', shopId: 's1', permissions: ['*'], onboardingStage: 'SECURITY' };

function setup() {
  render(
    <MemoryRouter initialEntries={['/security-setup']}>
      <Routes>
        <Route path="/security-setup" element={<SecuritySetupPage />} />
        <Route path="/dashboard" element={<p>Dashboard home</p>} />
        <Route path="/login" element={<p>Login page</p>} />
      </Routes>
    </MemoryRouter>,
  );
  return userEvent.setup();
}

afterEach(cleanup);
beforeEach(() => {
  vi.clearAllMocks();
  useAuthStore.getState().setSession('token', owner);
});

describe('Two-step verification setup for owners and admins', () => {
  it('enrols, shows backup codes once, then returns to the workspace', async () => {
    vi.mocked(api.post)
      .mockResolvedValueOnce({ data: { data: { challengeToken: 'ch1', manualCode: 'ABCD EFGH', qrCodeDataUrl: null } } })
      .mockResolvedValueOnce({ data: { data: { backupCodes: ['AAAA-1111', 'BBBB-2222'] } } });
    vi.mocked(api.get).mockResolvedValue({ data: { data: { ...owner, onboardingStage: 'DONE' } } });
    const user = setup();

    await user.click(screen.getByRole('button', { name: 'Set up authenticator' }));
    expect(api.post).toHaveBeenCalledWith('/auth/mfa/settings/enroll/start');
    await user.type(await screen.findByLabelText('6-digit code from the app'), '123456');
    await user.click(screen.getByRole('button', { name: 'Turn on two-step verification' }));
    expect(api.post).toHaveBeenCalledWith('/auth/mfa/settings/enroll/verify', { token: 'ch1', code: '123456' });

    expect(await screen.findByText('AAAA-1111')).toBeInTheDocument();
    await user.click(screen.getByRole('button', { name: 'I saved my backup codes' }));
    expect(await screen.findByText('Dashboard home')).toBeInTheDocument();
    expect(useAuthStore.getState().user?.onboardingStage).toBe('DONE');
  });

  it('shows the API error and keeps the user on the page when the code is wrong', async () => {
    vi.mocked(api.post)
      .mockResolvedValueOnce({ data: { data: { challengeToken: 'ch1', manualCode: 'ABCD', qrCodeDataUrl: null } } })
      .mockRejectedValueOnce({ isAxiosError: true, response: { status: 400, data: { error: { message: 'Invalid authenticator code. 4 attempt(s) remaining.' } } } });
    const user = setup();
    await user.click(screen.getByRole('button', { name: 'Set up authenticator' }));
    await user.type(await screen.findByLabelText('6-digit code from the app'), '000000');
    await user.click(screen.getByRole('button', { name: 'Turn on two-step verification' }));
    expect(await screen.findByRole('alert')).toHaveTextContent('Invalid authenticator code');
    expect(screen.queryByText('Dashboard home')).not.toBeInTheDocument();
  });

  it('sends a user who no longer needs setup back to their home', async () => {
    useAuthStore.getState().setSession('token', { ...owner, onboardingStage: 'DONE' });
    setup();
    await waitFor(() => expect(screen.getByText('Dashboard home')).toBeInTheDocument());
  });
});
