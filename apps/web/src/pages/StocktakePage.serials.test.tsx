import { beforeEach, describe, expect, it, vi } from 'vitest';
import { fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';
import { StocktakePage } from './StocktakePage';
import { serialNeed } from '@/hooks/use-serial-numbers';

const patch = vi.fn();
const toastError = vi.fn();
type Item = { id: string; productId: string; countedQty: number; expectedQty: number; serialNumbers: string[]; serialTracked?: number; product: { productCode: string; description: string; isSerialised?: boolean } };
const state: { status: string; items: Item[] } = { status: 'COUNTING', items: [] };
const phone = (over: Partial<Item> = {}): Item => ({ id: 'i1', productId: 'p1', countedQty: 3, expectedQty: 4, serialNumbers: [], serialTracked: 4, product: { productCode: 'PHONE', description: 'Phone', isSerialised: true }, ...over });
vi.mock('@/api/client', () => ({
  api: { get: vi.fn(async () => ({ data: { data: [{ id: 'st-1', sessionNumber: 'STK-1', status: state.status, items: state.items }] } })), patch: (...args: unknown[]) => patch(...args), post: vi.fn() },
}));
vi.mock('@/hooks/use-users', () => ({ useUsers: () => ({ data: [{ id: 'u2', name: 'Ravi', role: { name: 'MANAGER' }, isActive: true }] }) }));
vi.mock('@/hooks/use-serial-numbers', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@/hooks/use-serial-numbers')>()),
  useSerialNumbers: () => ({ data: [{ id: 'a', serial: 'PH-1' }] }),
}));
const modules = { serials: true };
vi.mock('@/hooks/use-module-config', () => ({ useModuleUsable: () => (key: string) => (key === 'serials' ? modules.serials : true), useCustomModuleLabel: () => () => null }));
vi.mock('@/store/authStore', () => ({ useAuthStore: (pick: (s: unknown) => unknown) => pick({ user: { id: 'me', shopId: 's1', companyId: 'c1' } }) }));
vi.mock('@/components/AppLayout', () => ({ AppLayout: ({ children }: { children: React.ReactNode }) => <>{children}</> }));
vi.mock('@/hooks/use-breadcrumbs', () => ({ useBreadcrumbs: () => ({ items: [], subtitle: undefined }) }));
vi.mock('sonner', () => ({ toast: { success: vi.fn(), error: (...args: unknown[]) => toastError(...args) } }));

const openSession = async () => {
  render(
    <MemoryRouter>
      <StocktakePage />
    </MemoryRouter>,
  );
  fireEvent.click(await screen.findByRole('button', { name: /STK-1/ }));
};

describe('StocktakePage serials (B3.7d)', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    patch.mockResolvedValue({ data: { data: {} } });
    modules.serials = true;
    state.status = 'COUNTING';
    state.items = [phone(), { id: 'i2', productId: 'p2', countedQty: 5, expectedQty: 4, serialNumbers: [], product: { productCode: 'TEE', description: 'Tee' } }];
  });

  it('names the missing serial of a short serialised line and saves only the serials, after typing stops', async () => {
    await openSession();
    const picker = screen.getByTestId('serial-picker');
    expect(within(picker).getByLabelText('Serials missing for Phone')).toBeInTheDocument();
    expect(picker).toHaveTextContent('0 of 1 chosen');
    fireEvent.click(within(picker).getByRole('button', { name: 'PH-1' }));
    await waitFor(() => expect(patch).toHaveBeenCalledWith('/stocktakes/st-1/items/i1', { serialNumbers: ['PH-1'] }), { timeout: 2000 });
    expect(patch).toHaveBeenCalledTimes(1);
    // The product that isn't serialised asks for none.
    expect(screen.getAllByTestId('serial-picker')).toHaveLength(1);
  });

  it('says when saving the serials fails', async () => {
    patch.mockRejectedValue({ response: { data: { error: { message: 'This stocktake is no longer countable' } } } });
    await openSession();
    fireEvent.click(within(screen.getByTestId('serial-picker')).getByRole('button', { name: 'PH-1' }));
    await waitFor(() => expect(toastError).toHaveBeenCalledWith('This stocktake is no longer countable'), { timeout: 2000 });
  });

  it('lets a rejected count be corrected, serials and count alike', async () => {
    state.status = 'REJECTED';
    await openSession();
    expect(screen.getByTestId('serial-picker')).toBeInTheDocument();
    expect(screen.getByLabelText('Counted quantity for Phone')).toBeEnabled();
  });

  it('saves serials still waiting before submitting, and shows the API reason when submit is refused', async () => {
    const { api } = await import('@/api/client');
    const postMock = api.post as unknown as ReturnType<typeof vi.fn>;
    postMock.mockRejectedValueOnce({ response: { data: { error: { message: 'STK-1 (PHONE): 4 held by serial but 3 counted: name at least 1 missing serial number (0 entered)' } } } });
    await openSession();
    fireEvent.click(within(screen.getByTestId('serial-picker')).getByRole('button', { name: 'PH-1' }));
    fireEvent.click(screen.getByRole('button', { name: 'Submit for approval' }));
    await waitFor(() => expect(postMock).toHaveBeenCalled());
    // The serial PATCH went out before the submit, not 500 ms later.
    expect(patch).toHaveBeenCalledWith('/stocktakes/st-1/items/i1', { serialNumbers: ['PH-1'] });
    expect(patch.mock.invocationCallOrder[0]).toBeLessThan(postMock.mock.invocationCallOrder[0]);
    await waitFor(() => expect(toastError).toHaveBeenCalledWith(expect.stringContaining('name at least 1 missing')));
  });

  it('keeps the serials editable on an approved count, and hides them once it is posted', async () => {
    state.status = 'APPROVED';
    const { unmount } = await (async () => {
      const r = render(
        <MemoryRouter>
          <StocktakePage />
        </MemoryRouter>,
      );
      fireEvent.click(await screen.findByRole('button', { name: /STK-1/ }));
      return r;
    })();
    expect(screen.getByText('Approved: only the serials can still be corrected.')).toBeInTheDocument();
    expect(screen.getByTestId('serial-picker')).toBeInTheDocument();
    unmount();
    state.status = 'POSTED';
    await openSession();
    expect(screen.queryByTestId('serial-picker')).toBeNull();
  });

  it('asks for no serials with the serials module off', async () => {
    modules.serials = false;
    await openSession();
    expect(screen.queryByTestId('serial-picker')).toBeNull();
  });

  it('works out how many serials a line asks for from the stock held after the count', () => {
    // 4 held by serial, snapshot 4 and still 4 on hand, 3 counted: name at least 1 missing.
    expect(serialNeed({ countedQty: 3, expectedQty: 4, serialTracked: 4, serialOnHand: 4 })).toMatchObject({ kind: 'missing', need: 1 });
    // One sold since the snapshot (on hand 3, 3 by serial), 3 counted: 2 will be in stock, name at least 1.
    expect(serialNeed({ countedQty: 3, expectedQty: 4, serialTracked: 3, serialOnHand: 3 })).toMatchObject({ kind: 'missing', need: 1, after: 2 });
    // 2 held by serial, 3 counted on a snapshot of 3: up to 1 may be named as found.
    expect(serialNeed({ countedQty: 3, expectedQty: 3, serialTracked: 2, serialOnHand: 3 })).toMatchObject({ kind: 'found', extra: 1 });
    // None held by serial (stock from before), 4 counted: up to 4 may be registered.
    expect(serialNeed({ countedQty: 4, expectedQty: 4, serialTracked: 0, serialOnHand: 4 })).toMatchObject({ kind: 'found', need: 0, extra: 4 });
  });



  it('retries a serial save that failed when submitting, and does not submit until it is saved', async () => {
    const { api } = await import('@/api/client');
    const postMock = api.post as unknown as ReturnType<typeof vi.fn>;
    postMock.mockResolvedValue({ data: { data: {} } });
    patch.mockRejectedValueOnce({ response: { data: { error: { message: 'Network glitch' } } } });
    await openSession();
    fireEvent.click(within(screen.getByTestId('serial-picker')).getByRole('button', { name: 'PH-1' }));
    // The debounced save fails...
    await waitFor(() => expect(toastError).toHaveBeenCalledWith('Network glitch'), { timeout: 2000 });
    // ...so Submit saves it again first, then submits.
    fireEvent.click(screen.getByRole('button', { name: 'Submit for approval' }));
    await waitFor(() => expect(postMock).toHaveBeenCalledWith('/stocktakes/st-1/submit', undefined));
    expect(patch).toHaveBeenCalledTimes(2);
    expect(patch.mock.calls[1]).toEqual(['/stocktakes/st-1/items/i1', { serialNumbers: ['PH-1'] }]);
    expect(patch.mock.invocationCallOrder[1]).toBeLessThan(postMock.mock.invocationCallOrder.at(-1)!);
  });

  it('never sends an older failed save over a newer one that succeeded', async () => {
    const { api } = await import('@/api/client');
    const postMock = api.post as unknown as ReturnType<typeof vi.fn>;
    postMock.mockResolvedValue({ data: { data: {} } });
    let failFirst: (reason: unknown) => void = () => undefined;
    patch.mockImplementationOnce(() => new Promise((_resolve, reject) => { failFirst = reject; }));
    await openSession();
    const picker = () => screen.getByTestId('serial-picker');
    fireEvent.click(within(picker()).getByRole('button', { name: 'PH-1' }));
    await waitFor(() => expect(patch).toHaveBeenCalledTimes(1), { timeout: 2000 });
    // While the first save is still under way, the line is changed back to none.
    fireEvent.click(within(picker()).getByRole('button', { name: 'PH-1' }));
    await new Promise((r) => setTimeout(r, 600));
    failFirst({ response: { status: 503, data: { error: { message: 'Busy' } } } });
    await waitFor(() => expect(patch).toHaveBeenCalledTimes(2));
    expect(patch.mock.calls[1]).toEqual(['/stocktakes/st-1/items/i1', { serialNumbers: [] }]);
    fireEvent.click(screen.getByRole('button', { name: 'Submit for approval' }));
    await waitFor(() => expect(postMock).toHaveBeenCalledWith('/stocktakes/st-1/submit', undefined));
    // Nothing stale was sent before the submit.
    expect(patch).toHaveBeenCalledTimes(2);
  });
});
