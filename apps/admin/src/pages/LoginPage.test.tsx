import { render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { MemoryRouter } from 'react-router-dom';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { authApi, type LoginResult } from '@/lib/platform-api';
import { LoginPage } from './LoginPage';

const step = (over: Partial<Extract<LoginResult, { kind: 'mfa' }>> = {}): LoginResult => ({ kind: 'mfa', challengeToken: 'ch', method: 'totp', hasApp: false, ...over });

async function signInTo(result: LoginResult) {
  vi.spyOn(authApi, 'login').mockResolvedValue(result);
  render(<MemoryRouter><LoginPage /></MemoryRouter>);
  const user = userEvent.setup();
  await user.type(screen.getByLabelText('Email'), 'ops@example.com');
  await user.type(screen.getByLabelText('Password'), 'not-a-real-password');
  await user.click(screen.getByRole('button', { name: 'Sign in' }));
  return user;
}

describe('LoginPage two-step', () => {
  afterEach(() => vi.restoreAllMocks());

  it('asks for the authenticator app when that is the way', async () => {
    await signInTo(step());
    expect(await screen.findByText('Enter the code from your authenticator app.')).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Send a new code' })).not.toBeInTheDocument();
  });

  it('names the mobile for mobile codes, sends a new one, and offers the app when there is one', async () => {
    const user = await signInTo(step({ method: 'sms', phone: '+91••••••1234', codeSent: true, hasApp: true }));
    const send = vi.spyOn(authApi, 'sendMfaCode').mockResolvedValue();
    const verify = vi.spyOn(authApi, 'verifyMfa').mockRejectedValue(new Error('no'));
    expect(await screen.findByText('Enter the code we sent to +91••••••1234.')).toBeInTheDocument();

    await user.click(screen.getByRole('button', { name: 'Send a new code' }));
    expect(send).toHaveBeenCalledWith('ch');
    expect(await screen.findByText('A new code is on its way.')).toBeInTheDocument();

    await user.type(screen.getByLabelText('Authentication code'), '111111');
    await user.click(screen.getByRole('button', { name: 'Verify' }));
    expect(verify).toHaveBeenLastCalledWith('ch', '111111', undefined);

    await user.click(screen.getByRole('button', { name: 'Use my authenticator app instead' }));
    expect(screen.getByText('Enter the code from your authenticator app.')).toBeInTheDocument();
    await user.type(screen.getByLabelText('Authentication code'), '222222');
    await user.click(screen.getByRole('button', { name: 'Verify' }));
    expect(verify).toHaveBeenLastCalledWith('ch', '222222', 'totp');
  });

  it('says why a code did not go out', async () => {
    await signInTo(step({ method: 'sms', phone: '+91••••••1234', codeSent: false, sendError: 'Please wait 19 seconds before requesting another code.' }));
    expect(await screen.findByRole('alert')).toHaveTextContent('Please wait 19 seconds');
    expect(screen.getByText('Enter the code for +91••••••1234.')).toBeInTheDocument();
  });
});
