import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { MemoryRouter } from 'react-router-dom';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { ToastProvider } from '@/components/ui/Toast';
import type { AccountDeletion } from '@/lib/account-deletions-api';
import { api } from '@/lib/api';
import { AccountDeletionsPage } from './AccountDeletionsPage';

const request = (over: Partial<AccountDeletion> = {}): AccountDeletion => ({
  id: 'd1',
  status: 'PENDING',
  scope: 'WORKSPACE',
  source: 'APP',
  requestedAt: '2027-01-02T10:00:00.000Z',
  dueAt: '2027-02-01T10:00:00.000Z',
  handledAt: null,
  handledBy: null,
  note: null,
  overdue: false,
  person: { name: 'Asha', email: 'asha@example.com' },
  workspaces: [{ id: 'c1', name: 'Asha Traders', code: 'ASHA', closed: true }],
  ...over,
});

const reply = (items: AccountDeletion[]) => ({ data: { success: true, data: { items, pending: items.filter((i) => i.status === 'PENDING').length } } });

const page = () =>
  render(
    <QueryClientProvider client={new QueryClient({ defaultOptions: { queries: { retry: false } } })}>
      <ToastProvider>
        <MemoryRouter>
          <AccountDeletionsPage />
        </MemoryRouter>
      </ToastProvider>
    </QueryClientProvider>,
  );

afterEach(() => vi.restoreAllMocks());

describe('Account deletions', () => {
  it('deletes only after the word is typed and a reason is given', async () => {
    vi.spyOn(api, 'get').mockResolvedValue(reply([request()]));
    const post = vi.spyOn(api, 'post').mockResolvedValue({ data: { success: true, data: { id: 'd1', status: 'COMPLETED' } } });
    const user = userEvent.setup();
    page();

    const row = (await screen.findByText('asha@example.com')).closest('tr')!;
    expect(within(row).getByText(/Asha Traders/)).toHaveTextContent('closed');
    await user.click(within(row).getByRole('button', { name: 'Delete asha@example.com' }));
    const dialog = screen.getByRole('dialog');
    await user.type(within(dialog).getByRole('textbox', { name: /Reason/ }), 'Asked for');
    expect(within(dialog).getByRole('button', { name: 'Delete account' })).toBeDisabled();
    await user.type(within(dialog).getByRole('textbox', { name: /to confirm/ }), 'DELETE');
    await user.click(within(dialog).getByRole('button', { name: 'Delete account' }));

    await waitFor(() => expect(post).toHaveBeenCalledWith('/platform/account-deletions/d1/complete', { reason: 'Asked for' }));
  });

  it('says that deleting closes a workspace that is still open', async () => {
    const open = [{ id: 'c1', name: 'Asha Traders', code: 'ASHA', closed: false }];
    vi.spyOn(api, 'get').mockResolvedValue(
      reply([
        request({ source: 'WEB', workspaces: open }),
        request({ id: 'd2', source: 'WEB', scope: 'LOGIN', person: { name: 'Bala', email: 'bala@example.com' }, workspaces: open }),
      ]),
    );
    const user = userEvent.setup();
    page();

    await user.click(await screen.findByRole('button', { name: 'Delete asha@example.com' }));
    expect(screen.getByRole('dialog')).toHaveTextContent('Still open: Asha Traders. Confirming closes it now');
    await user.click(within(screen.getByRole('dialog')).getByRole('button', { name: 'Cancel' }));

    // Somebody who only leaves a workspace closes nothing.
    await user.click(screen.getByRole('button', { name: 'Delete bala@example.com' }));
    expect(screen.getByRole('dialog')).not.toHaveTextContent('Still open');
  });

  it('offers no decision on a handled request, and names no erased person', async () => {
    vi.spyOn(api, 'get').mockResolvedValue(reply([request({ status: 'COMPLETED', person: null, handledBy: 'admin@example.com' })]));
    page();

    expect(await screen.findByText('Erased account')).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: /^(Delete|Reject)/ })).not.toBeInTheDocument();
  });
});
