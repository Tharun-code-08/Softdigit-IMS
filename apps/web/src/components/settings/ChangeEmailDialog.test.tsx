import { afterEach, describe, expect, it, vi } from 'vitest';
import { cleanup, render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { api } from '@/api/client';
import { ChangeEmailDialog } from './ChangeEmailDialog';

vi.mock('@/api/client', () => ({ api: { get: vi.fn(), post: vi.fn(), patch: vi.fn() } }));
afterEach(() => {
  cleanup();
  vi.clearAllMocks();
});

function show() {
  render(<ChangeEmailDialog open onOpenChange={() => undefined} currentEmail="priya@example.com" />);
  return userEvent.setup();
}

describe('ChangeEmailDialog', () => {
  it('sends a code to the current address, then a link to the new one', async () => {
    vi.mocked(api.post).mockImplementation(async (url: string) => {
      if (url === '/auth/me/email-change/start') return { data: { data: { ticket: 't-1', codeSentTo: 'pr•••@example.com' } } };
      return { data: { data: { linkSentTo: 'new@example.com' } } };
    });
    const user = show();
    await user.type(screen.getByLabelText('New email address'), 'New@Example.com');
    await user.click(screen.getByRole('button', { name: 'Send code' }));
    expect(api.post).toHaveBeenCalledWith('/auth/me/email-change/start', { newEmail: 'New@Example.com' });
    expect(await screen.findByText(/pr•••@example.com/)).toBeTruthy();

    await user.type(screen.getByLabelText('Code'), '12a3456');
    await user.click(screen.getByRole('button', { name: 'Continue' }));
    expect(api.post).toHaveBeenCalledWith('/auth/me/email-change/verify', { ticket: 't-1', code: '123456' });
    expect(await screen.findByText(/Open it within an hour/)).toBeTruthy();
    expect(screen.getByText('new@example.com')).toBeTruthy();
  });

  it('shows the server’s reason when the address cannot be used', async () => {
    vi.mocked(api.post).mockRejectedValue({ isAxiosError: true, response: { status: 409, data: { message: 'Another account already uses this address.' } } });
    const user = show();
    await user.type(screen.getByLabelText('New email address'), 'taken@example.com');
    await user.click(screen.getByRole('button', { name: 'Send code' }));
    expect((await screen.findByRole('alert')).textContent).toContain('Another account already uses this address.');
  });
});
