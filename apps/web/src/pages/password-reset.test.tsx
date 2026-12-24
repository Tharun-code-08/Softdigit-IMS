import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { cleanup, render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { MemoryRouter, Route, Routes } from 'react-router-dom';
import { ForgotPasswordPage } from './ForgotPasswordPage';
import { ResetPasswordPage } from './ResetPasswordPage';

// The real portal-api runs against a fake server: the pages go by the code of its refusal.
vi.mock('@/lib/session', () => ({ initializeSessionFromAuthResponse: vi.fn() }));
vi.mock('@/components/TurnstileField', () => ({ TurnstileField: () => null }));

const answer = (status: number, body: object) => new Response(JSON.stringify(body), { status });
const refuse = (status: number, code: string, message: string) => answer(status, { success: false, error: { code, message } });
/** What the server answers when the new password is sent. */
let completed: () => Response;

function open(path: string) {
  render(
    <QueryClientProvider client={new QueryClient()}>
      <MemoryRouter initialEntries={[path]}>
        <Routes>
          <Route path="/reset-password" element={<ResetPasswordPage />} />
          <Route path="/forgot-password" element={<ForgotPasswordPage />} />
        </Routes>
      </MemoryRouter>
    </QueryClientProvider>,
  );
  return userEvent.setup();
}
async function sendNewPassword(user: ReturnType<typeof userEvent.setup>) {
  await user.type(await screen.findByLabelText('New password'), 'a long password 1!');
  await user.type(screen.getByLabelText('Confirm password'), 'a long password 1!');
  await user.click(screen.getByRole('button', { name: 'Reset password and sign in' }));
}

beforeEach(() => {
  completed = () => refuse(403, 'NO_WORKSPACE', 'You are not a member of any workspace any more.');
  vi.stubGlobal('fetch', vi.fn(async (url: string) => {
    if (url.includes('/complete')) return completed();
    if (url.includes('/password-reset/link')) return answer(200, { success: true, data: { email: 'ravi@example.com', expiresAt: '2026-12-24T12:00:00Z' } });
    return answer(200, { success: true, data: { ok: true } });
  }));
});
afterEach(() => { cleanup(); vi.unstubAllGlobals(); });

describe('a new password of somebody who is in no workspace', () => {
  const saved = /^Your new password is saved\. .*If you have an invitation, open it from your email and join there with your password\./;

  it('is saved, and the link in the mail is not asked for once more', async () => {
    await sendNewPassword(open('/reset-password?token=t1'));
    expect(await screen.findByText(saved)).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Reset password and sign in' })).not.toBeInTheDocument();
    expect(screen.queryByRole('alert')).not.toBeInTheDocument();
  });

  it('is saved with a code too, and the code is not asked for once more', async () => {
    const user = open('/forgot-password');
    await user.type(screen.getByLabelText('Email'), 'ravi@example.com');
    await user.click(screen.getByRole('button', { name: 'Send code' }));
    await user.type(await screen.findByLabelText('Reset code'), '123456');
    await sendNewPassword(user);
    expect(await screen.findByText(saved)).toBeInTheDocument();
    expect(screen.queryByLabelText('Reset code')).not.toBeInTheDocument();
    expect(screen.queryByRole('alert')).not.toBeInTheDocument();
  });
});

it('keeps the form after any other refusal, with the reason', async () => {
  completed = () => refuse(400, 'BAD_REQUEST', 'Reset link is invalid or expired.');
  await sendNewPassword(open('/reset-password?token=t1'));
  expect(await screen.findByRole('alert')).toHaveTextContent('Reset link is invalid or expired.');
  expect(screen.getByRole('button', { name: 'Reset password and sign in' })).toBeEnabled();
});
