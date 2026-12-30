import { beforeEach, describe, expect, it, vi } from 'vitest';
import { fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { toast } from 'sonner';
import type { PersonFace } from '@/hooks/use-hr-faces';
import { FaceCard } from './FaceCard';

// The real hooks run against a fake API, so these tests see exactly what is sent.
const api = vi.hoisted(() => ({ get: vi.fn(), post: vi.fn() }));
vi.mock('@/api/client', () => ({ api }));
vi.mock('sonner', () => ({ toast: { success: vi.fn(), error: vi.fn(), warning: vi.fn() } }));

const ok = (data: unknown) => ({ data: { success: true, data, meta: {} } });
const refuse = (status: number, code: string, message: string) => ({ response: { status, data: { success: false, error: { code, message } } } });
const picture = { id: 'f1', registeredAt: '2026-12-23T03:28:00Z', confirmedAt: null, confirmedBy: null };
const waiting: PersonFace = { state: 'WAITS_FOR_HR', from: '2026-12-01', answeredAt: '2026-12-23T03:27:00Z', picture, confirmedBefore: null, mayDecide: true };

function show(face: PersonFace) {
  api.get.mockResolvedValue(ok(face));
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  render(<QueryClientProvider client={client}><FaceCard employeeId="e1" name="Asha Rao" /></QueryClientProvider>);
  return client;
}
const card = async () => within(await screen.findByTestId('face-card'));
const dialog = async () => within(await screen.findByRole('dialog'));

beforeEach(() => { vi.clearAllMocks(); });

describe('the face check of a person', () => {
  it('is confirmed by the picture that was looked at, which is loaded only after a press', async () => {
    api.post.mockResolvedValueOnce(ok({ id: 'f1', photo: 'QUJD' })).mockResolvedValue(ok({ ok: true }));
    const client = show(waiting);
    const inside = await card();
    expect(inside.getByText('To confirm')).toBeInTheDocument();
    expect(api.post).not.toHaveBeenCalled();
    fireEvent.click(inside.getByRole('button', { name: 'View and confirm' }));
    const window = await dialog();
    expect(api.post).toHaveBeenCalledWith('/attendance/faces/e1/open');
    expect(window.getByRole('img', { name: 'Registered picture of Asha Rao' })).toHaveAttribute('src', 'data:image/jpeg;base64,QUJD');
    fireEvent.click(window.getByRole('button', { name: 'Confirm: this is Asha Rao' }));
    await waitFor(() => expect(api.post).toHaveBeenLastCalledWith('/attendance/faces/e1/confirm', { id: 'f1' }));
    await waitFor(() => expect(screen.queryByRole('dialog')).not.toBeInTheDocument());
    expect(toast.success).toHaveBeenCalled();
    expect(JSON.stringify(client.getQueryCache().getAll().map((query) => query.state.data))).not.toContain('QUJD');
  });

  it('asks to confirm another picture than the one that was confirmed', async () => {
    api.post.mockResolvedValueOnce(ok({ id: 'f2', photo: 'QUJD' })).mockResolvedValue(ok({ ok: true }));
    show({ ...waiting, state: 'REGISTERED', picture: { ...picture, confirmedAt: '2026-12-23T05:00:00Z', confirmedBy: 'Meena' } });
    fireEvent.click((await card()).getByRole('button', { name: 'View' }));
    fireEvent.click((await dialog()).getByRole('button', { name: 'Confirm: this is Asha Rao' }));
    await waitFor(() => expect(api.post).toHaveBeenLastCalledWith('/attendance/faces/e1/confirm', { id: 'f2' }));
  });

  it('says that HR had confirmed an earlier picture', async () => {
    show({ ...waiting, confirmedBefore: '2026-12-10T05:00:00Z' });
    const inside = await card();
    expect(inside.getByText('This is not the first picture')).toBeInTheDocument();
    expect(inside.getByText('Earlier picture confirmed')).toBeInTheDocument();
  });

  it('is asked for again with a reason', async () => {
    api.post.mockResolvedValue(ok({ ok: true }));
    show({ ...waiting, state: 'REGISTERED', picture: { ...picture, confirmedAt: '2026-12-23T05:00:00Z', confirmedBy: 'Meena' } });
    fireEvent.click((await card()).getByRole('button', { name: 'Register again' }));
    const window = await dialog();
    expect(window.getByText(/compared with the old picture stay as they are/)).toBeInTheDocument();
    fireEvent.click(window.getByRole('button', { name: 'Register again' }));
    expect(await window.findByText('Write why.')).toBeInTheDocument();
    expect(api.post).not.toHaveBeenCalled();
    fireEvent.change(window.getByLabelText('Reason'), { target: { value: ' Too dark ' } });
    fireEvent.click(window.getByRole('button', { name: 'Register again' }));
    await waitFor(() => expect(api.post).toHaveBeenCalledWith('/attendance/faces/e1/again', { id: 'f1', reason: 'Too dark' }));
  });

  it('says that HR marks the days of somebody who refused', async () => {
    show({ ...waiting, state: 'REFUSED', picture: null });
    const inside = await card();
    expect(inside.getByText('Refused: HR marks the days.')).toBeInTheDocument();
    expect(inside.queryByRole('button')).not.toBeInTheDocument();
  });

  it('has no buttons for the own picture or that of the Owner', async () => {
    show({ ...waiting, mayDecide: false });
    const inside = await card();
    expect(inside.getByText('You cannot look at this picture or decide about it.')).toBeInTheDocument();
    expect(inside.queryByRole('button')).not.toBeInTheDocument();
  });

  it('is not there while the company does not have it', async () => {
    api.get.mockRejectedValue(refuse(403, 'NOT_SWITCHED_ON', 'Not yet'));
    render(<QueryClientProvider client={new QueryClient({ defaultOptions: { queries: { retry: false } } })}><FaceCard employeeId="e1" name="Asha Rao" /></QueryClientProvider>);
    await waitFor(() => expect(api.get).toHaveBeenCalledWith('/attendance/faces/e1'));
    expect(screen.queryByTestId('face-card')).not.toBeInTheDocument();
    expect(screen.queryByRole('alert')).not.toBeInTheDocument();
  });
});
