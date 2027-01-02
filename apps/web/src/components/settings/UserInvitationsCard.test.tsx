import { beforeEach, describe, expect, it, vi } from 'vitest';
import { act, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { toast } from 'sonner';
import { UserInvitationsCard } from './UserInvitationsCard';

const api = vi.hoisted(() => ({ get: vi.fn(), delete: vi.fn() }));
vi.mock('@/api/client', () => ({ api }));
vi.mock('sonner', () => ({ toast: { success: vi.fn(), error: vi.fn() } }));

const ok = (data: unknown) => ({ data: { success: true, data } });
const invitation = {
  id: 'i1', email: 'ravi@x.test', name: 'Ravi', role: { id: 'r1', name: 'SALES' }, shop: { id: 's1', shopNumber: 'S1', shopName: 'Main' },
  invitedBy: { id: 'u1', name: 'Asha' }, invitedAt: '2027-01-02T04:30:00Z', expiresAt: '2027-01-05T04:30:00Z',
};
let listed: unknown[];

function show() {
  render(<QueryClientProvider client={new QueryClient({ defaultOptions: { queries: { retry: false } } })}><UserInvitationsCard /></QueryClientProvider>);
}
async function cancelAndConfirm() {
  fireEvent.click(await screen.findByRole('button', { name: 'Cancel the invitation of ravi@x.test' }));
  const dialog = within(await screen.findByRole('alertdialog', { name: 'Cancel the invitation of ravi@x.test?' }));
  expect(api.delete).not.toHaveBeenCalled();
  return dialog;
}

beforeEach(() => {
  vi.clearAllMocks();
  listed = [invitation];
  api.get.mockImplementation(async () => ok(listed));
});

describe('open invitations of users', () => {
  it('says who was invited, as what, by whom and until when', async () => {
    listed = [invitation, { ...invitation, id: 'i2', email: 'mala@x.test', name: null, invitedBy: null }];
    show();
    const list = within(await screen.findByRole('region', { name: 'Open invitations' }));
    expect(api.get).toHaveBeenCalledWith('/users/invitations');
    expect(list.getByText('ravi@x.test')).toBeInTheDocument();
    expect(list.getByText(/^Ravi · Sales · Main · invited by Asha · open until .*2027/)).toBeInTheDocument();
    expect(list.getByText(/^Sales · Main · open until .*2027/)).toBeInTheDocument();
  });

  it('asks before it cancels one, and reads the list again', async () => {
    api.delete.mockImplementation(async () => { listed = []; return ok({ ok: true }); });
    show();
    fireEvent.click((await cancelAndConfirm()).getByRole('button', { name: 'Cancel invitation' }));
    await waitFor(() => expect(screen.queryByText('ravi@x.test')).not.toBeInTheDocument());
    expect(api.delete.mock.calls).toEqual([['/users/invitations/i1']]);
    expect(toast.success).toHaveBeenCalledWith('Invitation cancelled.');
  });

  it('cancels nothing when the person goes back', async () => {
    show();
    fireEvent.click((await cancelAndConfirm()).getByRole('button', { name: 'Go back' }));
    await waitFor(() => expect(screen.queryByRole('alertdialog')).not.toBeInTheDocument());
    expect(api.delete).not.toHaveBeenCalled();
  });

  it('shows why it was refused and reads the list again: the person has joined meanwhile', async () => {
    const message = 'This invitation was already accepted or cancelled.';
    api.delete.mockImplementation(async () => { listed = []; throw { response: { status: 409, data: { success: false, error: { code: 'CONFLICT', message } } } }; });
    show();
    fireEvent.click((await cancelAndConfirm()).getByRole('button', { name: 'Cancel invitation' }));
    await waitFor(() => expect(toast.error).toHaveBeenCalledWith(message));
    await waitFor(() => expect(screen.queryByText('ravi@x.test')).not.toBeInTheDocument());
  });

  it('shows nothing without an open invitation, or from a server that does not know them', async () => {
    listed = [];
    const settled = () => act(() => new Promise<void>((done) => { setTimeout(done, 0); }));
    show();
    await settled();
    expect(api.get).toHaveBeenCalledTimes(1);
    expect(screen.queryByRole('region')).not.toBeInTheDocument();
    api.get.mockRejectedValue({ response: { status: 400 } });
    show();
    await settled();
    expect(api.get).toHaveBeenCalledTimes(2);
    expect(screen.queryByRole('region')).not.toBeInTheDocument();
  });
});
