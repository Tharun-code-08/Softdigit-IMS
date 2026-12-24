import { beforeEach, describe, expect, it, vi } from 'vitest';
import { fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { MemoryRouter } from 'react-router-dom';
import { toast } from 'sonner';
import { useAuthStore } from '@/store/authStore';
import { choose } from '@/test/choose';
import { SettingsPage } from './SettingsPage';

const api = vi.hoisted(() => ({ get: vi.fn(), post: vi.fn(), patch: vi.fn(), delete: vi.fn() }));
vi.mock('@/api/client', () => ({ api, applyAccessToken: vi.fn() }));
vi.mock('@/components/AppLayout', () => ({ AppLayout: ({ children }: { children: React.ReactNode }) => <>{children}</> }));
vi.mock('sonner', () => ({ toast: { success: vi.fn(), error: vi.fn() } }));

const ok = (data: unknown) => ({ data: { success: true, data } });
const worksForHr = 'This person already works for HR in the company. The Owner can change their role in the list of users.';

async function invite(email: string) {
  render(
    <QueryClientProvider client={new QueryClient({ defaultOptions: { queries: { retry: false } } })}>
      <MemoryRouter initialEntries={['/settings?tab=users']}><SettingsPage /></MemoryRouter>
    </QueryClientProvider>,
  );
  fireEvent.click(await screen.findByRole('button', { name: 'Invite User' }));
  const dialog = within(await screen.findByRole('dialog', { name: 'Invite User' }));
  fireEvent.change(dialog.getByLabelText('Email'), { target: { value: email } });
  choose(dialog.getByLabelText('Role'), 'Sales');
  fireEvent.click(dialog.getByRole('button', { name: 'Send invite' }));
  await waitFor(() => expect(api.post).toHaveBeenCalledWith('/users/invite', expect.objectContaining({ email })));
}

beforeEach(() => {
  vi.clearAllMocks();
  useAuthStore.setState({ accessToken: 'token', user: { id: 'u1', companyId: 'co-1', shopId: 's1', email: 'owner@x.test', name: 'Owner', role: 'OWNER', permissions: [] } } as never);
  api.get.mockImplementation(async (url: string) => {
    if (url === '/users') return ok([{ id: 'u2', name: 'Meena', email: 'meena@x.test', role: { name: 'SALES' }, shopId: null, shop: null, isActive: true, createdAt: '2026-12-01T00:00:00Z' }]);
    if (url === '/shops') return ok([]);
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
