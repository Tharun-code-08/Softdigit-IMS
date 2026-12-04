import { afterEach, describe, expect, it, vi } from 'vitest';
import { cleanup, render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { MemoryRouter } from 'react-router-dom';
import { portalGet, portalPost } from '@/lib/portal-api';
import { EmailUnsubscribePage } from './EmailUnsubscribePage';

vi.mock('@/lib/portal-api', () => ({ portalGet: vi.fn(), portalPost: vi.fn() }));
afterEach(() => {
  cleanup();
  vi.clearAllMocks();
});

function show(search: string) {
  render(
    <MemoryRouter initialEntries={[`/email-preferences/unsubscribe${search}`]}>
      <EmailUnsubscribePage />
    </MemoryRouter>,
  );
  return userEvent.setup();
}

describe('EmailUnsubscribePage', () => {
  it('changes nothing until the button is clicked, then unsubscribes and can undo', async () => {
    vi.mocked(portalGet).mockResolvedValue({ email: 'pr•••@example.com', productTips: true });
    vi.mocked(portalPost)
      .mockResolvedValueOnce({ email: 'pr•••@example.com', productTips: false })
      .mockResolvedValueOnce({ email: 'pr•••@example.com', productTips: true });
    const user = show('?token=abc.def');

    expect(await screen.findByText('Stop product tips?')).toBeTruthy();
    expect(portalGet).toHaveBeenCalledWith('/email-preferences/unsubscribe', { token: 'abc.def' });
    expect(portalPost).not.toHaveBeenCalled();

    await user.click(screen.getByRole('button', { name: 'Unsubscribe from product tips' }));
    expect(portalPost).toHaveBeenCalledWith('/email-preferences/unsubscribe?token=abc.def');
    expect(await screen.findByText('You are unsubscribed')).toBeTruthy();

    await user.click(screen.getByRole('button', { name: 'Turn product tips back on' }));
    expect(portalPost).toHaveBeenLastCalledWith('/email-preferences/resubscribe?token=abc.def');
    expect(await screen.findByText(/Product tips are back on/)).toBeTruthy();
  });

  it('explains a link without a token', () => {
    show('');
    expect(screen.getByRole('alert').textContent).toMatch(/link is incomplete/);
    expect(portalGet).not.toHaveBeenCalled();
  });

  it('shows why a bad link does not work', async () => {
    vi.mocked(portalGet).mockRejectedValue(new Error('This unsubscribe link is not valid.'));
    show('?token=bad');
    expect((await screen.findByRole('alert')).textContent).toContain('This unsubscribe link is not valid.');
  });
});
