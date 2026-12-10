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

  it('words a news-and-offers link as news, and undoes only that', async () => {
    vi.mocked(portalGet).mockResolvedValue({ email: 'pr•••@example.com', scope: 'news', enabled: true });
    vi.mocked(portalPost)
      .mockResolvedValueOnce({ email: 'pr•••@example.com', scope: 'news', enabled: false })
      .mockResolvedValueOnce({ email: 'pr•••@example.com', scope: 'news', enabled: true });
    const user = show('?token=abc.def.news');

    expect(await screen.findByText('Stop news and offers?')).toBeTruthy();
    expect(screen.queryByText(/product tips/i)).toBeNull();
    await user.click(screen.getByRole('button', { name: 'Unsubscribe from news and offers' }));
    expect(portalPost).toHaveBeenCalledWith('/email-preferences/unsubscribe?token=abc.def.news');
    expect(await screen.findByText('You are unsubscribed')).toBeTruthy();
    expect(screen.getByText(/gets no news and offers/)).toBeTruthy();

    await user.click(screen.getByRole('button', { name: 'Turn news and offers back on' }));
    expect(portalPost).toHaveBeenLastCalledWith('/email-preferences/resubscribe?token=abc.def.news');
    expect(await screen.findByText(/News and offers are back on/)).toBeTruthy();
  });

  it('shows a link that is already off as off, whichever kind it is', async () => {
    vi.mocked(portalGet).mockResolvedValue({ email: 'pr•••@example.com', scope: 'news', enabled: false });
    show('?token=abc.def.news');
    expect(await screen.findByText('News and offers are off')).toBeTruthy();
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
