import { afterEach, describe, expect, it, vi } from 'vitest';
import { cleanup, render, screen, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { api } from '@/api/client';
import { EmailPreferencesCard } from './EmailPreferencesCard';

vi.mock('@/api/client', () => ({ api: { get: vi.fn(), put: vi.fn() } }));
vi.mock('sonner', () => ({ toast: { success: vi.fn(), error: vi.fn() } }));
afterEach(() => {
  cleanup();
  vi.clearAllMocks();
});

const groups = (tips: boolean, news = false) => [
  { key: 'security', label: 'Security', description: 'Codes', canTurnOff: false, enabled: true },
  { key: 'account', label: 'Account', description: 'Account', canTurnOff: false, enabled: true },
  { key: 'billing', label: 'Billing', description: 'Billing', canTurnOff: false, enabled: true },
  { key: 'tips', label: 'Product tips', description: 'Tips', canTurnOff: true, enabled: tips },
  { key: 'news', label: 'News and offers', description: 'News', canTurnOff: true, enabled: news },
];

function show() {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  render(
    <QueryClientProvider client={client}>
      <EmailPreferencesCard />
    </QueryClientProvider>,
  );
  return userEvent.setup();
}

describe('EmailPreferencesCard', () => {
  it('shows security, account and billing as always on, and switches product tips', async () => {
    vi.mocked(api.get).mockResolvedValue({ data: { data: { email: 'priya@example.com', groups: groups(true) } } });
    vi.mocked(api.put).mockResolvedValue({ data: { data: { email: 'priya@example.com', groups: groups(false) } } });
    const user = show();

    expect(await screen.findByText(/priya@example.com/)).toBeTruthy();
    const card = screen.getByTestId('email-preferences-card');
    expect(within(card).getAllByText('Always on')).toHaveLength(3);

    const tips = screen.getByRole('switch', { name: 'Product tips emails' });
    expect(tips.getAttribute('aria-checked')).toBe('true');
    await user.click(tips);
    expect(api.put).toHaveBeenCalledWith('/email-preferences/me', { productTips: false });
    expect((await screen.findByRole('switch', { name: 'Product tips emails' })).getAttribute('aria-checked')).toBe('false');
  });

  it('switches news and offers on its own, leaving product tips as they were', async () => {
    vi.mocked(api.get).mockResolvedValue({ data: { data: { email: 'priya@example.com', groups: groups(true, false) } } });
    vi.mocked(api.put).mockResolvedValue({ data: { data: { email: 'priya@example.com', groups: groups(true, true) } } });
    const user = show();

    const news = await screen.findByRole('switch', { name: 'News and offers emails' });
    expect(news.getAttribute('aria-checked')).toBe('false'); // off until the person asks for it
    await user.click(news);
    expect(api.put).toHaveBeenCalledWith('/email-preferences/me', { news: true });
    expect((await screen.findByRole('switch', { name: 'News and offers emails' })).getAttribute('aria-checked')).toBe('true');
    expect(screen.getByRole('switch', { name: 'Product tips emails' }).getAttribute('aria-checked')).toBe('true');
  });
});
