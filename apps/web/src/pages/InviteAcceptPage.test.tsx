import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { cleanup, render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { MemoryRouter, Route, Routes } from 'react-router-dom';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { InviteAcceptPage } from './InviteAcceptPage';
import { portalGet } from '@/lib/portal-api';

const { googleProps } = vi.hoisted(() => ({ googleProps: vi.fn() }));
vi.mock('@/lib/portal-api', () => ({ portalGet: vi.fn(), portalPost: vi.fn() }));
vi.mock('@/lib/session', () => ({ initializeSessionFromAuthResponse: vi.fn() }));
vi.mock('@/components/TurnstileField', () => ({ TurnstileField: () => null }));
vi.mock('@/components/auth/GoogleSignIn', () => ({ GoogleSignIn: (props: Record<string, unknown>) => { googleProps(props); return <div>Google sign-in</div>; } }));
afterEach(cleanup);
beforeEach(() => {
  vi.clearAllMocks();
  vi.mocked(portalGet).mockResolvedValue({ email: 'ravi@example.com', roleName: 'SALES', companyName: 'Asha Traders', expiresAt: new Date().toISOString() });
});
function setup() {
  render(<QueryClientProvider client={new QueryClient()}><MemoryRouter initialEntries={['/invite/accept?token=invite-token-123']}><Routes><Route path="/invite/accept" element={<InviteAcceptPage />} /></Routes></MemoryRouter></QueryClientProvider>);
  return userEvent.setup();
}

describe('Accept an invitation', () => {
  it('offers Google first, for the invited email, carrying the invitation', async () => {
    setup();
    expect(await screen.findByText('Google sign-in')).toBeInTheDocument();
    expect(screen.getByText('ravi@example.com', { selector: 'strong' })).toBeInTheDocument();
    expect(googleProps).toHaveBeenCalledWith(expect.objectContaining({ mode: 'signup', start: { purpose: 'invite', inviteToken: 'invite-token-123' } }));
    expect(screen.queryByLabelText('Password')).not.toBeInTheDocument();
  });

  it('keeps setting a password available', async () => {
    const user = setup();
    await user.click(await screen.findByRole('button', { name: 'Set a password instead' }));
    expect(screen.getByLabelText('Password')).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Accept and continue' })).toBeInTheDocument();
  });
});
