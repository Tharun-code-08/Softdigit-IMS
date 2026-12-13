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
  vi.resetAllMocks();
  vi.mocked(api.get).mockResolvedValue({ data: { data: { enabled: false, phone: null } } });
  useAuthStore.getState().setSession('token', owner);
});

describe('Two-step verification setup for owners and admins', () => {
  it('opens on mobile codes: number, code, backup codes, then back to the workspace', async () => {
    vi.mocked(api.get)
      .mockResolvedValueOnce({ data: { data: { enabled: false, phone: null } } })
      .mockResolvedValue({ data: { data: { ...owner, onboardingStage: 'DONE' } } });
    vi.mocked(api.post)
      .mockResolvedValueOnce({ data: { data: { token: 'ph1', phone: '+91••••••3210', channel: 'sms', channels: { sms: true, whatsapp: true }, testCode: null } } })
      .mockResolvedValueOnce({ data: { data: { channel: 'whatsapp', phone: '+91••••••3210' } } })
      .mockResolvedValueOnce({ data: { data: { backupCodes: ['AAAA-1111', 'BBBB-2222'], phone: '+91••••••3210' } } });
    const user = setup();

    await user.type(await screen.findByLabelText('Mobile number'), '98765 43210');
    await user.click(screen.getByRole('button', { name: 'Send code' }));
    expect(api.post).toHaveBeenCalledWith('/auth/mfa/settings/phone/start', { phone: '98765 43210', channel: 'sms', currentCode: undefined });
    expect(await screen.findByText(/sent a 6-digit code by text message to \+91••••••3210/)).toBeInTheDocument();

    await user.click(screen.getByRole('button', { name: 'Send on WhatsApp instead' }));
    expect(api.post).toHaveBeenCalledWith('/auth/mfa/settings/phone/resend', { token: 'ph1', phone: '98765 43210', channel: 'whatsapp' });
    expect(await screen.findByText(/new code on WhatsApp/)).toBeInTheDocument();

    await user.type(screen.getByLabelText('6-digit code'), '123456');
    await user.click(screen.getByRole('button', { name: 'Turn on two-step verification' }));
    expect(api.post).toHaveBeenCalledWith('/auth/mfa/settings/phone/verify', { token: 'ph1', phone: '98765 43210', code: '123456' });

    expect(await screen.findByText('AAAA-1111')).toBeInTheDocument();
    await user.click(screen.getByRole('button', { name: 'I saved my backup codes' }));
    expect(await screen.findByText('Dashboard home')).toBeInTheDocument();
    expect(useAuthStore.getState().user?.onboardingStage).toBe('DONE');
  });

  it('offers the verified number on the account without retyping it', async () => {
    vi.mocked(api.get).mockResolvedValueOnce({ data: { data: { enabled: false, phone: '+91••••••3210' } } });
    vi.mocked(api.post).mockResolvedValueOnce({ data: { data: { token: 'ph1', phone: '+91••••••3210', channel: 'sms', channels: { sms: true, whatsapp: false }, testCode: null } } });
    const user = setup();
    await waitFor(() => expect(screen.getByText(/the number on your account/)).toBeInTheDocument());
    await user.click(screen.getByRole('button', { name: 'Send code' }));
    expect(api.post).toHaveBeenCalledWith('/auth/mfa/settings/phone/start', { phone: undefined, channel: 'sms', currentCode: undefined });
    expect(await screen.findByLabelText('6-digit code')).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Send on WhatsApp instead' })).not.toBeInTheDocument();
  });

  it('shows a number waiting for approval as a note, not an error', async () => {
    const message = 'This number is on another account. SoftdigitIMS has to approve using it on both, and we have sent the request. Try again once it is approved.';
    vi.mocked(api.post).mockRejectedValueOnce({ response: { status: 409, data: { success: false, error: { code: 'NUMBER_NEEDS_APPROVAL', message } } } });
    const user = setup();

    await user.type(await screen.findByLabelText('Mobile number'), '98765 43210');
    await user.click(screen.getByRole('button', { name: 'Send code' }));

    expect(await screen.findByRole('status')).toHaveTextContent('SoftdigitIMS has to approve');
    expect(screen.queryByRole('alert')).not.toBeInTheDocument();
    expect(screen.queryByLabelText('6-digit code')).not.toBeInTheDocument();
  });

  it('offers the authenticator app as another method', async () => {
    vi.mocked(api.get)
      .mockResolvedValueOnce({ data: { data: { enabled: false, phone: null } } })
      .mockResolvedValue({ data: { data: { ...owner, onboardingStage: 'DONE' } } });
    vi.mocked(api.post)
      .mockResolvedValueOnce({ data: { data: { challengeToken: 'ch1', manualCode: 'ABCD EFGH', qrCodeDataUrl: null } } })
      .mockResolvedValueOnce({ data: { data: { backupCodes: ['AAAA-1111'] } } });
    const user = setup();

    await user.click(await screen.findByRole('button', { name: 'Use another method: authenticator app (MFA)' }));
    await user.click(screen.getByRole('button', { name: 'Set up authenticator' }));
    expect(api.post).toHaveBeenCalledWith('/auth/mfa/settings/enroll/start');
    await user.type(await screen.findByLabelText('6-digit code from the app'), '123456');
    await user.click(screen.getByRole('button', { name: 'Turn on two-step verification' }));
    expect(api.post).toHaveBeenCalledWith('/auth/mfa/settings/enroll/verify', { token: 'ch1', code: '123456' });
    expect(await screen.findByText('AAAA-1111')).toBeInTheDocument();
  });

  it('shows the API error and keeps the user on the page when the code is wrong', async () => {
    vi.mocked(api.get).mockResolvedValueOnce({ data: { data: { enabled: false, phone: null } } });
    vi.mocked(api.post)
      .mockResolvedValueOnce({ data: { data: { token: 'ph1', phone: '+91••••••3210', channel: 'sms', channels: { sms: true, whatsapp: true }, testCode: null } } })
      .mockRejectedValueOnce({ isAxiosError: true, response: { status: 400, data: { error: { message: 'That code is not correct.' } } } });
    const user = setup();
    await user.type(await screen.findByLabelText('Mobile number'), '9876543210');
    await user.click(screen.getByRole('button', { name: 'Send code' }));
    await user.type(await screen.findByLabelText('6-digit code'), '000000');
    await user.click(screen.getByRole('button', { name: 'Turn on two-step verification' }));
    expect(await screen.findByRole('alert')).toHaveTextContent('That code is not correct');
    expect(screen.queryByText('Dashboard home')).not.toBeInTheDocument();
  });

  it('sends a user who no longer needs setup back to their home', async () => {
    useAuthStore.getState().setSession('token', { ...owner, onboardingStage: 'DONE' });
    setup();
    await waitFor(() => expect(screen.getByText('Dashboard home')).toBeInTheDocument());
  });
});
