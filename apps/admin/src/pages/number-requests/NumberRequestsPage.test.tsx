import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { ToastProvider } from '@/components/ui/Toast';
import { api } from '@/lib/api';
import type { NumberRequest } from '@/lib/number-requests-api';
import { NumberRequestsPage } from './NumberRequestsPage';

const request = (over: Partial<NumberRequest> = {}): NumberRequest => ({
  id: 'r1',
  status: 'PENDING',
  phone: '+91••••••3210',
  createdAt: '2026-12-13T10:00:00.000Z',
  decidedAt: null,
  decidedBy: null,
  requester: { id: 'u2', name: 'Second Owner', email: 'second@example.com', workspaces: ['Second Traders'] },
  holders: [{ id: 'u1', name: 'First Owner', email: 'first@example.com', workspaces: ['First Traders'] }],
  inUse: false,
  ...over,
});

const reply = (items: NumberRequest[]) => ({ data: { success: true, data: { items, pending: items.filter((i) => i.status === 'PENDING').length } } });

const page = () =>
  render(
    <QueryClientProvider client={new QueryClient({ defaultOptions: { queries: { retry: false } } })}>
      <ToastProvider>
        <NumberRequestsPage />
      </ToastProvider>
    </QueryClientProvider>,
  );

afterEach(() => vi.restoreAllMocks());

describe('Number requests', () => {
  it('shows who asks and who has the number, and approves with a reason', async () => {
    vi.spyOn(api, 'get').mockResolvedValue(reply([request()]));
    const post = vi.spyOn(api, 'post').mockResolvedValue({ data: { success: true, data: { id: 'r1', status: 'APPROVED', changed: true } } });
    const user = userEvent.setup();
    page();

    const row = (await screen.findByText('second@example.com')).closest('tr')!;
    expect(within(row).getByText('first@example.com')).toBeInTheDocument();
    expect(screen.getByText('1 waiting for you.')).toBeInTheDocument();

    await user.click(within(row).getByRole('button', { name: 'Approve second@example.com' }));
    const dialog = screen.getByRole('dialog');
    expect(within(dialog).getByText(/Signing in by number still opens the account that has it now/)).toBeInTheDocument();
    await user.type(within(dialog).getByRole('textbox'), 'Same owner');
    await user.click(within(dialog).getByRole('button', { name: 'Approve' }));

    await waitFor(() => expect(post).toHaveBeenCalledWith('/platform/phone-requests/r1/approve', { reason: 'Same owner' }));
  });

  it('offers no decision once the number is in use on both accounts', async () => {
    vi.spyOn(api, 'get').mockResolvedValue(reply([request({ status: 'APPROVED', decidedBy: 'admin@example.com', inUse: true })]));
    page();

    expect(await screen.findByText('In use on both')).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: /Approve|Reject/ })).not.toBeInTheDocument();
  });
});
