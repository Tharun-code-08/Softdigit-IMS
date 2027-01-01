import { cleanup, render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { MemoryRouter } from 'react-router-dom';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { portalPost } from '@/lib/portal-api';
import { DeleteAccountPage } from './DeleteAccountPage';

vi.mock('@/lib/portal-api', () => ({ portalPost: vi.fn() }));
vi.mock('@/components/marketing/MarketingHeader', () => ({ MarketingHeader: () => null }));
vi.mock('@/components/marketing/MarketingFooter', () => ({ MarketingFooter: () => null }));

beforeEach(() => vi.stubEnv('VITE_TURNSTILE_SITE_KEY', ''));
afterEach(() => {
  cleanup();
  vi.clearAllMocks();
  vi.unstubAllEnvs();
});

function show(hash = '') {
  render(
    <MemoryRouter initialEntries={[`/delete-account${hash}`]}>
      <DeleteAccountPage />
    </MemoryRouter>,
  );
  return userEvent.setup();
}

describe('DeleteAccountPage', () => {
  it('says what is erased and kept, and emails a link to the address', async () => {
    vi.mocked(portalPost).mockResolvedValue({ message: 'If an account uses that address, we have emailed a link to it.' });
    const user = show();
    expect(screen.getByRole('heading', { name: 'What is erased' })).toBeTruthy();
    expect(screen.getByRole('heading', { name: 'What is kept' })).toBeTruthy();

    await user.click(screen.getByRole('button', { name: 'Email me a link' }));
    expect(portalPost).not.toHaveBeenCalled();
    await user.type(screen.getByLabelText('Email address you sign in with'), 'asha@example.com');
    await user.click(screen.getByRole('button', { name: 'Email me a link' }));

    expect(portalPost).toHaveBeenCalledWith('/public/account-deletion', { email: 'asha@example.com' });
    expect(await screen.findByText(/we have emailed a link/)).toBeTruthy();
  });

  it('confirms only on a click, with the token from the link', async () => {
    vi.mocked(portalPost).mockResolvedValue({ scope: 'WORKSPACE', dueAt: '2027-02-01T00:00:00.000Z', closes: ['Asha Traders'] });
    const user = show('#token=abc123');
    expect(portalPost).not.toHaveBeenCalled();

    await user.click(screen.getByRole('button', { name: 'Delete my account' }));
    expect(portalPost).toHaveBeenCalledWith('/public/account-deletion/confirm', { token: 'abc123' });
    expect(await screen.findByText(/Asha Traders closes when we handle the request/)).toBeTruthy();
  });

  it('offers a new link when the old one no longer works', async () => {
    vi.mocked(portalPost).mockRejectedValue(new Error('This link has expired or was used already. Ask for a new one.'));
    const user = show('#token=old');
    await user.click(screen.getByRole('button', { name: 'Delete my account' }));
    expect(await screen.findByRole('alert')).toHaveProperty('textContent', 'This link has expired or was used already. Ask for a new one.');
    await user.click(screen.getByRole('button', { name: 'Ask for a new link' }));
    expect(screen.getByRole('button', { name: 'Email me a link' })).toBeTruthy();
  });
});
