import { beforeEach, describe, expect, it, vi } from 'vitest';
import { act, fireEvent, render, screen, within } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';
import { MaterialRequestsPage } from './MaterialRequestsPage';
import type { MaterialRequest } from '@/hooks/use-material-requests';
import { pickProduct, productOptions } from '@/test/product-picker';

const create = vi.fn();
const submit = vi.fn();
const cancel = vi.fn();
const reorder = vi.fn();
const state: { list: MaterialRequest[]; one: MaterialRequest | undefined } = { list: [], one: undefined };
const base: MaterialRequest = {
  id: 'mr-1',
  requestNumber: 'MR00001',
  requestDate: '2027-01-12',
  requiredBy: '2027-01-20',
  purpose: 'PURCHASE',
  status: 'DRAFT',
  source: 'MANUAL',
  notes: null,
  requestedById: 'me',
  approvalAssigneeId: null,
  approvalId: null,
  rejectionReason: null,
  shopId: 'shop-1',
  shop: { id: 'shop-1', shopNumber: 'S1', shopName: 'Main street' },
  items: [{ id: 'l1', productId: 'p1', quantity: '12', notes: 'Weekend', product: { id: 'p1', productCode: 'TEE-S', description: 'Tee (S)', uom: 'PCS' } }],
  _count: { items: 1 },
};

vi.mock('@/hooks/use-material-requests', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@/hooks/use-material-requests')>()),
  useMaterialRequests: () => ({ data: state.list, isLoading: false }),
  useMaterialRequest: () => ({ data: state.one }),
  useCreateMaterialRequest: () => ({ mutate: create, isPending: false }),
  useUpdateMaterialRequest: () => ({ mutate: vi.fn(), isPending: false }),
  useSubmitMaterialRequest: () => ({ mutate: submit, isPending: false }),
  useCancelMaterialRequest: () => ({ mutate: cancel, isPending: false }),
  useReorderCheck: () => ({ mutate: reorder, isPending: false }),
  // The approvers route leaves the person asking out; 'me' is listed here to show the page filters it too.
  useMaterialRequestApprovers: () => ({ data: [{ id: 'me', name: 'Me' }, { id: 'boss', name: 'Asha (manager)' }] }),
}));
vi.mock('@/hooks/use-products', () => ({
  useProducts: () => ({
    data: { items: [{ id: 'p1', productCode: 'TEE-S', description: 'Tee (S)', uom: 'PCS' }, { id: 'tee', productCode: 'TEE', description: 'Tee', uom: 'PCS', isTemplate: true }] },
  }),
}));
vi.mock('@/components/material-requests/RequestOrdersPanel', () => ({ RequestOrdersPanel: () => null }));
vi.mock('@/hooks/use-shops', () => ({ useShops: () => ({ data: [{ id: 'shop-1', shopName: 'Main street' }] }) }));
vi.mock('@/lib/permissions', () => ({ hasPermission: () => true, hasAnyPermission: () => true }));
vi.mock('@/store/authStore', () => ({ useAuthStore: (pick: (s: unknown) => unknown) => pick({ user: { id: 'me', shopId: 'shop-1', companyId: 'c1' } }) }));
vi.mock('@/components/AppLayout', () => ({ AppLayout: ({ children }: { children: React.ReactNode }) => <>{children}</> }));
vi.mock('@/hooks/use-breadcrumbs', () => ({ useBreadcrumbs: () => ({ items: [], subtitle: undefined }) }));
vi.mock('@/hooks/use-module-config', () => ({ useCustomModuleLabel: () => () => null }));
const toastSuccess = vi.fn();
vi.mock('sonner', () => ({ toast: { success: (...a: unknown[]) => toastSuccess(...a), error: vi.fn() } }));

vi.mock('@/components/comments/CommentsPanel', () => ({
  CommentsPanel: ({ kind, recordId }: { kind: string; recordId: string }) => <div data-testid="comments-panel">{kind}:{recordId}</div>,
}));

const postComment = vi.hoisted(() => vi.fn());
vi.mock('@/lib/comment-outbox', async (original) => ({ ...(await original<typeof import('@/lib/comment-outbox')>()), postComment }));

const renderAt = (url = '/material-requests') =>
  render(
    <MemoryRouter initialEntries={[url]}>
      <MaterialRequestsPage />
    </MemoryRouter>,
  );

describe('MaterialRequestsPage (B3.3a)', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    state.list = [base];
    state.one = base;
  });

  it('opens a request from anywhere on its row', () => {
    renderAt();
    expect(screen.queryByTestId('comments-panel')).not.toBeInTheDocument();
    fireEvent.click(within(screen.getByTestId('material-request-list')).getByText('Main street'));
    expect(screen.getByTestId('comments-panel')).toHaveTextContent('material-requests:mr-1');
  });

  it('shows the comments of the request that is open', () => {
    renderAt('/material-requests?record=mr-1');
    expect(screen.getByTestId('comments-panel')).toHaveTextContent('material-requests:mr-1');
  });

  it('sends the comment with a new request, then shows it', async () => {
    postComment.mockReset().mockResolvedValue({ sent: true, failed: 0 });
    renderAt();
    fireEvent.click(screen.getByRole('button', { name: 'New request' }));
    const form = screen.getByTestId('material-request-form');
    pickProduct(within(form).getByLabelText('Line 1 product'), 'TEE-S');
    fireEvent.change(within(form).getByLabelText('Comment'), { target: { value: 'For the weekend' } });
    fireEvent.click(within(form).getByRole('button', { name: 'Save' }));
    const [, done] = create.mock.calls[0] as [unknown, { onSuccess: (r: unknown) => Promise<void> }];
    await act(() => done.onSuccess({ ...base, id: 'mr-9', requestNumber: 'MR00009' }));
    expect(postComment).toHaveBeenCalledWith('material-requests', 'mr-9', expect.objectContaining({ body: 'For the weekend' }), expect.any(Function));
    expect(screen.queryByTestId('material-request-form')).not.toBeInTheDocument();
  });

  it('shows no comment box when changing a saved request', () => {
    renderAt('/material-requests?record=mr-1');
    fireEvent.click(screen.getByRole('button', { name: 'Change' }));
    expect(within(screen.getByTestId('material-request-form')).queryByLabelText('Comment')).not.toBeInTheDocument();
  });

  it('lists requests and raises a new one for the shop, without templates to pick', () => {
    renderAt();
    expect(screen.getByTestId('material-request-list')).toHaveTextContent('MR00001Main streetBuy120 Jan 2027Draft');
    fireEvent.click(screen.getByRole('button', { name: 'New request' }));
    const form = screen.getByTestId('material-request-form');
    expect(within(form).getByLabelText('Shop')).toHaveValue('shop-1');
    expect(productOptions(within(form).getByLabelText('Line 1 product'))).toEqual([expect.stringContaining('TEE-S — Tee (S)')]);
    pickProduct(within(form).getByLabelText('Line 1 product'), 'TEE-S');
    fireEvent.change(within(form).getByLabelText('Line 1 quantity'), { target: { value: '24' } });
    fireEvent.change(within(form).getByLabelText('To'), { target: { value: 'TRANSFER' } });
    fireEvent.click(within(form).getByRole('button', { name: 'Save' }));
    expect(create).toHaveBeenCalledWith({ shopId: 'shop-1', purpose: 'TRANSFER', requiredBy: undefined, notes: undefined, items: [{ productId: 'p1', quantity: 24, notes: undefined }] }, expect.anything());
  });

  it('checks reorder levels on demand and marks the requests it raised (B3.3b)', () => {
    state.list = [{ ...base, source: 'REORDER' }];
    renderAt();
    expect(screen.getByTestId('material-request-list')).toHaveTextContent('MR00001Reorder');
    fireEvent.click(screen.getByRole('button', { name: 'Check reorder levels' }));
    const [, opts] = reorder.mock.calls[0] as [undefined, { onSuccess: (run: unknown) => void }];
    opts.onSuccess({ requests: [{ id: 'mr-2', requestNumber: 'MR00002', shopId: 'shop-1', lines: 3 }], checked: 5, skippedOpen: 0 });
    expect(toastSuccess).toHaveBeenLastCalledWith('Raised MR00002 for products at their reorder level');
    opts.onSuccess({ requests: [], checked: 5, skippedOpen: 2 });
    expect(toastSuccess).toHaveBeenLastCalledWith('Products at their reorder level are already asked for or ordered');
    opts.onSuccess({ requests: [], checked: 5, skippedOpen: 0 });
    expect(toastSuccess).toHaveBeenLastCalledWith('No products are at their reorder level');
  });

  it("shows a draft's lines and sends it to someone else for approval", () => {
    renderAt('/material-requests?record=mr-1');
    const detail = screen.getByTestId('material-request-detail');
    expect(within(detail).getByTestId('material-request-lines')).toHaveTextContent('TEE-S Tee (S)12 PCSWeekend');
    // The requester isn't offered as their own approver.
    expect(within(within(detail).getByLabelText('Approver')).queryByText('Me')).toBeNull();
    expect(within(detail).getByRole('button', { name: 'Send for approval' })).toBeDisabled();
    fireEvent.change(within(detail).getByLabelText('Approver'), { target: { value: 'boss' } });
    fireEvent.click(within(detail).getByRole('button', { name: 'Send for approval' }));
    expect(submit).toHaveBeenCalledWith({ id: 'mr-1', approverId: 'boss' }, expect.anything());
  });

  it('points a waiting request at Approvals, and shows why one was rejected', () => {
    state.one = { ...base, status: 'PENDING_APPROVAL', approvalAssigneeId: 'boss', approvalId: 'ap-1' };
    const { unmount } = renderAt('/material-requests?record=mr-1');
    expect(screen.getByText(/Waiting for Asha \(manager\)/)).toBeInTheDocument();
    expect(screen.getByRole('link', { name: 'Approvals' })).toHaveAttribute('href', '/approvals/ap-1');
    expect(screen.queryByRole('button', { name: 'Send for approval' })).toBeNull();
    expect(screen.queryByRole('button', { name: 'Cancel request' })).toBeNull();
    unmount();

    state.one = { ...base, status: 'REJECTED', rejectionReason: 'Too many' };
    renderAt('/material-requests?record=mr-1');
    expect(screen.getByText('Rejected: Too many')).toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: 'Cancel request' }));
    expect(cancel).toHaveBeenCalledWith('mr-1', expect.anything());
  });
});
