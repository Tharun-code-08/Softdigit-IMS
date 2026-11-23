import { afterEach, describe, expect, it, vi } from 'vitest';
import { cleanup, render, screen, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { api } from '@/api/client';
import { UserShopAccessCard } from './UserShopAccessCard';

vi.mock('@/api/client', () => ({ api: { get: vi.fn(), put: vi.fn() } }));
vi.mock('sonner', () => ({ toast: { success: vi.fn(), error: vi.fn() } }));
vi.mock('@/hooks/use-shops', () => ({
  useShops: () => ({
    data: [
      { id: 'a-1', shopNumber: 'A1', shopName: 'Home', isActive: true },
      { id: 'a-2', shopNumber: 'A2', shopName: 'Second', isActive: true },
      { id: 'a-3', shopNumber: 'A3', shopName: 'Third', isActive: true },
    ],
  }),
}));
afterEach(cleanup);

function show(access: unknown) {
  vi.mocked(api.get).mockResolvedValue({ data: { data: access } });
  vi.mocked(api.put).mockImplementation(async (_url: string, body: unknown) => ({ data: { data: { ...(access as object), grants: (body as { grants: unknown[] }).grants } } }));
  render(<QueryClientProvider client={new QueryClient({ defaultOptions: { queries: { retry: false } } })}><UserShopAccessCard userId="u1" /></QueryClientProvider>);
  return userEvent.setup();
}

describe('UserShopAccessCard (B6.1b)', () => {
  it('lists the other shops, with a role for each one ticked, and saves them', async () => {
    const user = show({ userId: 'u1', role: 'SALES', homeShopId: 'a-1', shopScoped: true, grants: [{ shopId: 'a-2', shopNumber: 'A2', shopName: 'Second', role: 'VIEWER' }] });
    const list = await screen.findByRole('list', { name: 'Shops they may work in' });
    // The home shop is not offered.
    expect(within(list).queryByText('Home')).toBeNull();
    expect(screen.getByLabelText('Role in Second')).toHaveValue('VIEWER');
    await user.click(within(list).getByRole('checkbox', { name: /Third/ }));
    await user.selectOptions(screen.getByLabelText('Role in Third'), 'WAREHOUSE_STAFF');
    await user.click(screen.getByRole('button', { name: 'Save shop access' }));
    expect(api.put).toHaveBeenCalledWith('/users/u1/shop-access', { grants: [{ shopId: 'a-2', role: 'VIEWER' }, { shopId: 'a-3', role: 'WAREHOUSE_STAFF' }] });
  });

  it('shows nothing for a company-wide role, who already works in every shop', async () => {
    show({ userId: 'u1', role: 'ACCOUNTANT', homeShopId: 'a-1', shopScoped: false, grants: [] });
    await new Promise((r) => setTimeout(r, 0));
    expect(screen.queryByRole('region', { name: 'Other shops' })).toBeNull();
  });
});
