import { beforeEach, describe, expect, it, vi } from 'vitest';
import { fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { MemoryRouter } from 'react-router-dom';
import { toast } from 'sonner';
import { useAuthStore } from '@/store/authStore';
import { choose, optionsOf } from '@/test/choose';
import { SettingsPage } from './SettingsPage';

// The switch measures itself; jsdom has no ResizeObserver.
globalThis.ResizeObserver ??= class {
  observe() {}
  unobserve() {}
  disconnect() {}
} as unknown as typeof ResizeObserver;

const api = vi.hoisted(() => ({ get: vi.fn(), post: vi.fn(), patch: vi.fn(), delete: vi.fn() }));
vi.mock('@/api/client', () => ({ api, applyAccessToken: vi.fn() }));
vi.mock('@/components/AppLayout', () => ({ AppLayout: ({ children }: { children: React.ReactNode }) => <>{children}</> }));
vi.mock('sonner', () => ({ toast: { success: vi.fn(), error: vi.fn() } }));

const ok = (data: unknown) => ({ data: { success: true, data } });
const worksForHr = 'This person already works for HR in the company. The Owner can change their role in the list of users.';

const shop = (id: string, shopName: string, isActive = true) => ({ id, shopNumber: id.toUpperCase(), shopName, isActive });
let shops: unknown[];

async function openWindow(button: string, title = button) {
  render(
    <QueryClientProvider client={new QueryClient({ defaultOptions: { queries: { retry: false } } })}>
      <MemoryRouter initialEntries={['/settings?tab=users']}><SettingsPage /></MemoryRouter>
    </QueryClientProvider>,
  );
  fireEvent.click(await screen.findByRole('button', { name: button }));
  return within(await screen.findByRole('dialog', { name: title }));
}
async function invite(email: string) {
  const dialog = await openWindow('Invite User');
  fireEvent.change(dialog.getByLabelText('Email'), { target: { value: email } });
  choose(dialog.getByLabelText('Role'), 'Sales');
  fireEvent.click(dialog.getByRole('button', { name: 'Send invite' }));
  await waitFor(() => expect(api.post).toHaveBeenCalledWith('/users/invite', { email, name: undefined, roleId: 'SALES', shopId: 's1' }));
}

beforeEach(() => {
  vi.clearAllMocks();
  useAuthStore.setState({ accessToken: 'token', user: { id: 'u1', companyId: 'co-1', shopId: 's1', email: 'owner@x.test', name: 'Owner', role: 'OWNER', permissions: [] } } as never);
  shops = [shop('s0', 'Old godown', false), shop('s2', 'T. Nagar'), shop('s1', 'Main')];
  api.get.mockImplementation(async (url: string) => {
    if (url === '/users') return ok([{ id: 'u2', name: 'Meena', email: 'meena@x.test', role: { name: 'SALES' }, shopId: 's2', shop: { id: 's2', shopNumber: 'S2', shopName: 'T. Nagar' }, isActive: true, createdAt: '2026-12-01T00:00:00Z' }]);
    if (url === '/shops') return ok(shops);
    throw new Error(`no answer for ${url}`);
  });
});

describe('inviting a user who is in the company already', () => {
  it.each([
    ['somebody who works only for HR, who is not in the list of users', 'kala@x.test', 'ALREADY_MEMBER', worksForHr, 'This person works only for HR. The Owner takes the HR role away under HR, Roles. Then invite them here.'],
    ['somebody who works for HR beside the role in the list', 'Meena@x.test', 'ALREADY_MEMBER', worksForHr, worksForHr],
    ['any other refusal', 'kala@x.test', 'CONFLICT', 'This person is already a member of your workspace.', 'This person is already a member of your workspace.'],
  ])('names a way that works: %s', async (_, email, code, message, shown) => {
    api.post.mockRejectedValue({ response: { status: 409, data: { success: false, error: { code, message } } } });
    await invite(email);
    await waitFor(() => expect(toast.error).toHaveBeenCalledWith(shown));
  });
});

describe('the home shop of a user', () => {
  it.each([['Invite User', 'Invite User'], ['Add User', 'Add New User']])('%s: one shop, never all of them, starting with the own one', async (button, title) => {
    const dialog = await openWindow(button, title);
    const field = dialog.getByLabelText('Home shop');
    expect(field).toHaveTextContent('Main');
    expect(optionsOf(field)).toEqual(['T. Nagar', 'Main']);
    const hint = 'This role works in all shops. The home shop is where they start.';
    choose(dialog.getByLabelText('Role'), 'Sales');
    expect(dialog.queryByText(hint)).not.toBeInTheDocument();
    choose(dialog.getByLabelText('Role'), 'Admin');
    expect(dialog.getByText(hint)).toBeInTheDocument();
  });

  it('has to be chosen when there is nothing to go by', async () => {
    shops = [shop('s2', 'T. Nagar'), shop('s3', 'Adyar')];
    const dialog = await openWindow('Invite User');
    fireEvent.change(dialog.getByLabelText('Email'), { target: { value: 'kala@x.test' } });
    choose(dialog.getByLabelText('Role'), 'Sales');
    fireEvent.click(dialog.getByRole('button', { name: 'Send invite' }));
    expect(await dialog.findByText('Shop is required')).toBeInTheDocument();
    expect(api.post).not.toHaveBeenCalled();
  });
});

describe('switching a user off', () => {
  const update = async (also?: (dialog: ReturnType<typeof within>) => void) => {
    const dialog = await openWindow('Edit Meena', 'Edit User');
    fireEvent.click(dialog.getByRole('switch', { name: 'Active' }));
    also?.(dialog);
    fireEvent.click(dialog.getByRole('button', { name: 'Update User' }));
    await waitFor(() => expect(toast.success).toHaveBeenCalledWith('User updated.'));
  };

  it('goes the way that works after the plan has ended, when nothing else changed', async () => {
    api.post.mockResolvedValue(ok({ id: 'u2', isActive: false }));
    await update();
    expect(api.post.mock.calls).toEqual([['/users/u2/switch-off']]);
    expect(api.patch).not.toHaveBeenCalled();
  });

  it('is saved with the other changes when there are any', async () => {
    api.patch.mockResolvedValue(ok({ id: 'u2', isActive: false }));
    await update((dialog) => choose(dialog.getByLabelText('Role'), 'Employee'));
    expect(api.patch.mock.calls).toEqual([['/users/u2', { name: 'Meena', roleId: 'EMPLOYEE', shopId: 's2', isActive: false }]]);
    expect(api.post).not.toHaveBeenCalled();
  });
});
