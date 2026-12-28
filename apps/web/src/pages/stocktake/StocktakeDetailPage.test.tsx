import { beforeEach, describe, expect, it, vi } from 'vitest';
import { fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { MemoryRouter, Route, Routes } from 'react-router-dom';
import { StocktakeDetailPage } from './StocktakeDetailPage';
import { serialNeed } from '@/hooks/use-serial-numbers';
import type { CountLine } from '@/lib/stocktake';

const patch = vi.fn();
const post = vi.fn();
const toastError = vi.fn();
const state: { status: string; items: CountLine[] } = { status: 'COUNTING', items: [] };
const viewer = { id: 'me' };

const line = (over: Partial<CountLine> = {}): CountLine => ({ id: 'i2', productId: 'p2', countedQty: 5, expectedQty: null, countedAt: '2026-12-17T10:00:00Z', flag: null, recountRequired: false, serialNumbers: [], product: { productCode: 'TEE', description: 'Tee' }, ...over });
/** A serial-numbered line, counted: the server shows its system figure so the serials can be asked for. */
const phone = (over: Partial<CountLine> = {}) => line({ id: 'i1', productId: 'p1', countedQty: 3, expectedQty: 4, serialTracked: 4, product: { productCode: 'PHONE', description: 'Phone', isSerialised: true }, ...over });

vi.mock('@/components/comments/CommentsPanel', () => ({ CommentsPanel: () => null }));
vi.mock('@/api/client', () => ({
  api: {
    get: vi.fn(async () => ({ data: { success: true, data: { id: 'st-1', sessionNumber: 'STK-1', countType: 'FULL', shopId: 's1', status: state.status, approvalAssigneeId: 'boss', startedById: 'me', items: state.items, clashes: [], history: [], people: [], shop: null, createdAt: '2026-12-17' } } })),
    patch: (...args: unknown[]) => patch(...args),
    post: (...args: unknown[]) => post(...args),
  },
}));
vi.mock('@/hooks/use-serial-numbers', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@/hooks/use-serial-numbers')>()),
  useSerialNumbers: () => ({ data: [{ id: 'a', serial: 'PH-1' }] }),
}));
const modules = { serials: true };
vi.mock('@/hooks/use-module-config', () => ({ useModuleUsable: () => (key: string) => (key === 'serials' ? modules.serials : true), useCustomModuleLabel: () => () => null }));
vi.mock('@/store/authStore', () => ({ useAuthStore: (pick: (s: unknown) => unknown) => pick({ user: { id: viewer.id, shopId: 's1', companyId: 'c1', role: 'OWNER', permissions: ['shop:write'] } }) }));
vi.mock('@/components/AppLayout', () => ({ AppLayout: ({ children }: { children: React.ReactNode }) => <>{children}</> }));
vi.mock('@/hooks/use-breadcrumbs', () => ({ useBreadcrumbs: () => ({ items: [], subtitle: undefined }) }));
vi.mock('sonner', () => ({ toast: { success: vi.fn(), error: (...args: unknown[]) => toastError(...args) } }));

const open = async () => {
  const view = render(
    <QueryClientProvider client={new QueryClient({ defaultOptions: { queries: { retry: false } } })}>
      <MemoryRouter initialEntries={['/stocktakes/st-1']}>
        <Routes>
          <Route path="/stocktakes/:id" element={<StocktakeDetailPage />} />
        </Routes>
      </MemoryRouter>
    </QueryClientProvider>,
  );
  await screen.findByTestId('count-status');
  return view;
};

/** The saved line, as the API answers a PATCH. */
const answer = (url: string, body: Partial<CountLine>) => {
  const current = state.items.find((i) => url.endsWith(i.id))!;
  return { data: { success: true, data: { ...current, ...body, countedAt: '2026-12-17T10:00:00Z' } } };
};
const submit = () => fireEvent.click(screen.getByRole('button', { name: 'Submit for approval' }));
const submitted = () => waitFor(() => expect(post).toHaveBeenCalledWith('/stocktakes/st-1/submit', {}));
const serialBox = () => within(screen.getByTestId('serial-picker'));

beforeEach(() => {
  vi.clearAllMocks();
  patch.mockImplementation(async (url: string, body: Partial<CountLine>) => answer(url, body));
  post.mockResolvedValue({ data: { success: true, data: {} } });
  modules.serials = true;
  viewer.id = 'me';
  state.status = 'COUNTING';
  state.items = [phone(), line()];
});

describe('counting', () => {
  it('saves a line once, when the number changes; an emptied box saves nothing', async () => {
    await open();
    const box = screen.getByLabelText('Counted quantity for Tee');
    fireEvent.change(box, { target: { value: '' } });
    fireEvent.blur(box);
    expect(box).toHaveValue(5);
    fireEvent.blur(box);
    expect(patch).not.toHaveBeenCalled();
    fireEvent.change(box, { target: { value: '6' } });
    fireEvent.blur(box);
    await waitFor(() => expect(patch).toHaveBeenCalledWith('/stocktakes/st-1/items/i2', { countedQty: 6 }));
    expect(patch).toHaveBeenCalledTimes(1);
  });

  it('waits for the number just typed before asking about uncounted lines', async () => {
    state.items = [line({ countedAt: null, countedQty: 0 })];
    await open();
    const box = screen.getByLabelText('Counted quantity for Tee');
    fireEvent.change(box, { target: { value: '7' } });
    fireEvent.blur(box);
    submit();
    await submitted();
    expect(screen.queryByText(/not counted$/)).toBeNull();
  });

  it('asks before recording uncounted lines as zero', async () => {
    state.items = [line({ countedAt: null, countedQty: 0 })];
    await open();
    submit();
    expect(await screen.findByText('1 line is not counted')).toBeInTheDocument();
    expect(post).not.toHaveBeenCalled();
    fireEvent.click(screen.getByRole('checkbox'));
    fireEvent.click(screen.getByRole('button', { name: 'Set the rest to 0 and submit' }));
    await waitFor(() => expect(post).toHaveBeenCalledWith('/stocktakes/st-1/submit', { zeroUncounted: true }));
  });

  it('does not let the approver count', async () => {
    viewer.id = 'boss';
    await open();
    expect(screen.queryByLabelText('Counted quantity for Tee')).toBeNull();
    expect(screen.getByRole('status')).toHaveTextContent('You approve this count');
  });
});

describe('serial numbers while counting (B3.7d)', () => {
  it('names the missing serial of a short line and saves only the serials, after typing stops', async () => {
    await open();
    expect(serialBox().getByLabelText('Serials missing for Phone')).toBeInTheDocument();
    expect(screen.getByTestId('serial-picker')).toHaveTextContent('0 of 1 chosen');
    fireEvent.click(serialBox().getByRole('button', { name: 'PH-1' }));
    await waitFor(() => expect(patch).toHaveBeenCalledWith('/stocktakes/st-1/items/i1', { serialNumbers: ['PH-1'] }), { timeout: 2000 });
    expect(patch).toHaveBeenCalledTimes(1);
    expect(screen.getAllByTestId('serial-picker')).toHaveLength(1);
  });

  it('saves serials still waiting before submitting, and shows why a submit was refused', async () => {
    post.mockRejectedValueOnce({ response: { status: 400, data: { error: { message: 'name at least 1 missing serial number' } } } });
    await open();
    fireEvent.click(serialBox().getByRole('button', { name: 'PH-1' }));
    submit();
    await submitted();
    expect(patch.mock.invocationCallOrder[0]).toBeLessThan(post.mock.invocationCallOrder[0]!);
    await waitFor(() => expect(toastError).toHaveBeenCalledWith(expect.stringContaining('name at least 1 missing')));
  });

  it('retries a save lost on the way when submitting', async () => {
    patch.mockRejectedValueOnce(new Error('Network Error'));
    await open();
    fireEvent.click(serialBox().getByRole('button', { name: 'PH-1' }));
    await waitFor(() => expect(toastError).toHaveBeenCalled(), { timeout: 2000 });
    submit();
    await submitted();
    expect(patch).toHaveBeenCalledTimes(2);
    expect(patch.mock.calls[1]).toEqual(['/stocktakes/st-1/items/i1', { serialNumbers: ['PH-1'] }]);
    expect(patch.mock.invocationCallOrder[1]).toBeLessThan(post.mock.invocationCallOrder[0]!);
  });

  it('never sends an older failed save over a newer one', async () => {
    let failFirst: (reason: unknown) => void = () => undefined;
    patch.mockImplementationOnce(() => new Promise((_resolve, reject) => { failFirst = reject; }));
    await open();
    fireEvent.click(serialBox().getByRole('button', { name: 'PH-1' }));
    await waitFor(() => expect(patch).toHaveBeenCalledTimes(1), { timeout: 2000 });
    fireEvent.click(serialBox().getByRole('button', { name: 'PH-1' }));
    await new Promise((r) => setTimeout(r, 600));
    failFirst({ response: { status: 503 } });
    await waitFor(() => expect(patch).toHaveBeenCalledTimes(2));
    expect(patch.mock.calls[1]).toEqual(['/stocktakes/st-1/items/i1', { serialNumbers: [] }]);
    submit();
    await submitted();
    expect(patch).toHaveBeenCalledTimes(2);
  });

  it('keeps serials editable on an approved count, and hides them once posted', async () => {
    state.status = 'APPROVED';
    const first = await open();
    expect(screen.getByText(/only the serials can still be corrected/)).toBeInTheDocument();
    expect(screen.getByTestId('serial-picker')).toBeInTheDocument();
    first.unmount();
    state.status = 'POSTED';
    await open();
    expect(screen.queryByTestId('serial-picker')).toBeNull();
  });

  it('asks for no serials with the serials module off', async () => {
    modules.serials = false;
    await open();
    expect(screen.queryByTestId('serial-picker')).toBeNull();
  });

  it('works out how many serials a line asks for from the stock held after the count', () => {
    expect(serialNeed({ countedQty: 3, expectedQty: 4, serialTracked: 4, serialOnHand: 4 })).toMatchObject({ kind: 'missing', need: 1 });
    expect(serialNeed({ countedQty: 3, expectedQty: 4, serialTracked: 3, serialOnHand: 3 })).toMatchObject({ kind: 'missing', need: 1, after: 2 });
    expect(serialNeed({ countedQty: 3, expectedQty: 3, serialTracked: 2, serialOnHand: 3 })).toMatchObject({ kind: 'found', extra: 1 });
    expect(serialNeed({ countedQty: 4, expectedQty: 4, serialTracked: 0, serialOnHand: 4 })).toMatchObject({ kind: 'found', need: 0, extra: 4 });
  });
});
