import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { act, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { MemoryRouter, Route, Routes, useLocation } from 'react-router-dom';
import { GoodsReceiptPage } from './GoodsReceiptPage';

// Query hooks return the same data object on every render, as TanStack Query does.
const mocks = vi.hoisted(() => ({

  guestHouse: false,
  po: undefined as unknown,
  poList: [] as unknown[],
  products: { items: [{ id: 'p1', productCode: 'OIL-01', description: 'Coconut Oil 1L', uom: 'unit', purchasePrice: 520, isActive: true }] },
  locations: [{ id: 'loc1', name: 'Main store', code: 'MAIN', isActive: true }],
  shops: [{ id: 's1', shopNumber: 'SH-001', shopName: 'HQ Store' }],
  detail: undefined as unknown,
  receiptPage: { items: [] as unknown[], meta: { total: 0, page: 1, limit: 10, totalPages: 1 } },
  create: vi.fn(),
  update: vi.fn(),
  post: vi.fn(),
  toastSuccess: vi.fn(),
  toastError: vi.fn(),
}));

vi.mock('@/components/AppLayout', () => ({ AppLayout: ({ children }: { children: React.ReactNode }) => <>{children}</> }));
vi.mock('@/hooks/use-goods-receipts', () => ({
  useGoodsReceipts: () => ({ data: mocks.receiptPage, isLoading: false, isError: false }),
  useGoodsReceipt: () => ({ data: mocks.detail, isError: false }),
  useCreateGoodsReceipt: () => ({ mutateAsync: mocks.create, isPending: false }),
  useUpdateGoodsReceipt: () => ({ mutateAsync: mocks.update, isPending: false }),
  usePostGoodsReceipt: () => ({ mutateAsync: mocks.post, isPending: false }),
  useDeleteGoodsReceipt: () => ({ mutateAsync: vi.fn(), isPending: false }),
}));
vi.mock('@/hooks/use-products', () => ({ useProducts: () => ({ data: mocks.products }) }));
vi.mock('@/hooks/use-purchase-orders', () => ({
  useAllPurchaseOrders: () => ({ data: mocks.poList }),
  usePurchaseOrder: (id: string) => ({ data: id ? mocks.po : undefined }),
}));
vi.mock('@/hooks/use-storage-locations', () => ({ useStorageLocations: () => ({ data: mocks.locations }) }));
vi.mock('@/hooks/use-shops', () => ({ useShops: () => ({ data: mocks.shops }) }));
// Products without other units (B3.1): the line shows its unit, as before.
vi.mock('@/hooks/use-units', () => ({ useProductUnits: () => ({ data: undefined }) }));
vi.mock('@/hooks/use-custom-fields', () => ({
  useCustomFieldFilters: () => ({ fields: [], values: {}, change: vi.fn(), param: undefined }),
  useCustomFieldForm: () => ({ reset: vi.fn(), validate: () => true, payload: () => ({}), showApiErrors: () => false }),
}));
vi.mock('@/components/shared/custom-fields-section', () => ({ CustomFieldCells: () => null, CustomFieldHeads: () => null, CustomFieldsSection: () => null, CustomFieldValuesList: () => null }));
vi.mock('@/components/shared/custom-field-filters', () => ({ CustomFieldFilters: () => null }));
vi.mock('@/components/shared', () => ({
  BarcodeInput: () => null,
  BarcodeNotFoundDialog: () => null,
  P2PFlowTimeline: () => null,
  PageHeader: ({ title, description, children }: { title: string; description?: string; children?: React.ReactNode }) => <header><h1>{title}</h1>{description && <p>{description}</p>}{children}</header>,
}));
vi.mock('@/hooks/use-business-template', () => ({ useIsGuestHouse: () => mocks.guestHouse }));
vi.mock('@/hooks/use-barcodes', () => ({ lookupBarcode: vi.fn() }));
vi.mock('@/hooks/use-module-config', () => ({ useModuleUsable: () => () => true }));
vi.mock('@/store/authStore', () => ({
  useAuthStore: (pick: (s: unknown) => unknown) => pick({ user: { id: 'u1', name: 'Owner', role: 'OWNER', permissions: [], shopId: null } }),
}));
vi.mock('@/hooks/use-suppliers', () => ({ useSuppliers: () => ({ data: [] }) }));
vi.mock('sonner', () => ({ toast: { success: mocks.toastSuccess, error: mocks.toastError } }));

vi.mock('@/components/comments/CommentsPanel', () => ({
  CommentsPanel: ({ kind, recordId }: { kind: string; recordId: string }) => <div data-testid="comments-panel">{kind}:{recordId}</div>,
}));

const postComment = vi.hoisted(() => vi.fn());
vi.mock('@/lib/comment-outbox', async (original) => ({ ...(await original<typeof import('@/lib/comment-outbox')>()), postComment }));

function Where() {
  const location = useLocation();
  return <output data-testid="where">{location.pathname}{location.search}</output>;
}

function renderAt(url: string) {
  return render(
    <MemoryRouter initialEntries={[url]}>
      <Routes>
        <Route path="/goods-receipts" element={<><GoodsReceiptPage /><Where /></>} />
        <Route path="/goods-receipts/new" element={<><GoodsReceiptPage createOnly /><Where /></>} />
      </Routes>
    </MemoryRouter>,
  );
}

const draft = {
  id: 'gr1', grNumber: 'GR-0001', grDate: '2026-11-20T00:00:00.000Z', supplierName: 'Acme Foods', status: 'DRAFT', shopId: 's1',
  purchaseOrderId: null, receiptType: 'FULL', receiptSource: 'OUTSIDE', inwardShift: null, supplierRef: 'INV-9', remarks: null, totalValue: 1040,
  items: [{ id: 'i1', productId: 'p1', quantity: 2, uom: 'unit', purchaseRate: 520, lineValue: 1040, batchNumber: 'B1', serialNumber: null, expiryDate: '2027-01-01T00:00:00.000Z', storageLocationId: 'loc1', product: { productCode: 'OIL-01', description: 'Coconut Oil 1L' } }],
};

describe('Receive stock: list buttons', () => {
  beforeEach(() => { vi.clearAllMocks(); setReceipts([]); mocks.po = undefined; mocks.poList = []; mocks.detail = undefined; });

  it('the empty-state button opens /goods-receipts/new', () => {
    renderAt('/goods-receipts');
    fireEvent.click(screen.getByTestId('gr-empty-new-receipt'));
    expect(screen.getByTestId('where')).toHaveTextContent(/^\/goods-receipts\/new$/);
    expect(screen.getByTestId('goods-receipt-editor')).toBeInTheDocument();
  });

  it('the top button opens the same /goods-receipts/new editor', () => {
    renderAt('/goods-receipts');
    fireEvent.click(screen.getByTestId('gr-top-new-receipt'));
    expect(screen.getByTestId('where')).toHaveTextContent(/^\/goods-receipts\/new$/);
    expect(screen.getByRole('heading', { name: 'New goods receipt' })).toBeInTheDocument();
  });

  it('shows the comments of the receipt it opens', async () => {
    mocks.detail = draft;
    renderAt('/goods-receipts?record=gr1');
    expect(await screen.findByTestId('comments-panel')).toHaveTextContent('goods-receipts:gr1');
  });

  it('does not open a side panel from the empty state', () => {
    renderAt('/goods-receipts');
    fireEvent.click(screen.getByTestId('gr-empty-new-receipt'));
    expect(screen.getByTestId('goods-receipt-editor').className).not.toMatch(/max-w-(sm|md|lg|xl|2xl)\b/);
  });
});

describe('Receive stock: receipt editor', () => {
  beforeEach(() => { vi.clearAllMocks(); setReceipts([]); mocks.po = undefined; mocks.poList = []; mocks.detail = undefined; });

  it('opens a new receipt in the page itself, not over it', () => {
    renderAt('/goods-receipts/new');
    const editor = screen.getByTestId('goods-receipt-editor');
    expect(editor.tagName).toBe('FORM');
    expect(editor.closest('[role="dialog"]')).toBeNull();
    expect(screen.getByRole('heading', { level: 1, name: 'New goods receipt' })).toBeInTheDocument();
    // The page scrolls as a whole; the actions stay pinned to the bottom.
    expect(screen.getByTestId('goods-receipt-editor-body').className).not.toMatch(/overflow-y-auto/);
    expect(within(editor).getByRole('button', { name: 'Save & Post' }).closest('.sticky')).not.toBeNull();
  });

  it('keeps every header and line field', () => {
    renderAt('/goods-receipts/new');
    const editor = within(screen.getByTestId('goods-receipt-editor'));
    for (const label of ['Receiving plant *', 'Purchase Order', 'Supplier Name *', 'GR Date *', 'Receipt Type *', 'Supplier reference', 'Note on printed document']) {
      expect(editor.getByText(label)).toBeInTheDocument();
    }
    for (const column of ['Product', 'Received quantity', 'UOM', 'Expiry date', 'Storage location', 'Batch number', 'Serial number', 'Purchase rate', 'Total value']) {
      expect(editor.getByRole('columnheader', { name: column })).toBeInTheDocument();
    }
    expect(editor.getByRole('button', { name: 'Cancel' })).toBeInTheDocument();
    expect(editor.getByRole('button', { name: 'Save as Draft' })).toBeInTheDocument();
    expect(editor.getByRole('button', { name: 'Save & Post' })).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Back' })).toBeInTheDocument();
  });

  it('Cancel on an untouched form goes back to the receipt list', () => {
    renderAt('/goods-receipts/new');
    fireEvent.click(screen.getByRole('button', { name: 'Cancel' }));
    expect(screen.getByTestId('where')).toHaveTextContent(/^\/goods-receipts$/);
  });

  it('asks before discarding typed changes', async () => {
    renderAt('/goods-receipts/new');
    fireEvent.change(screen.getByLabelText('Supplier Name *'), { target: { value: 'Acme Foods' } });
    fireEvent.click(screen.getByRole('button', { name: 'Back' }));
    expect(await screen.findByText('Discard changes?')).toBeInTheDocument();
    expect(screen.getByTestId('where')).toHaveTextContent(/^\/goods-receipts\/new$/);
  });

  it('opens a draft for editing in the same full-screen editor', () => {
    setReceipts([draft]);
    renderAt('/goods-receipts');
    fireEvent.click(screen.getByRole('button', { name: /edit/i }));
    const editor = screen.getByTestId('goods-receipt-editor');
    expect(editor.className).toMatch(/\binset-0\b/);
    expect(within(editor).getByRole('heading', { name: 'Edit goods receipt GR-0001' })).toBeInTheDocument();
    expect(within(editor).getByLabelText('Supplier Name *')).toHaveValue('Acme Foods');
    expect(within(editor).getByLabelText('Purchase rate, line 1')).toHaveValue(520);
  });

  it.each([true, false])('takes part of a unit at a four-decimal rate on the Guest house template only (%s)', async (guestHouse) => {
    mocks.guestHouse = guestHouse;
    try {
      setReceipts([draft]);
      mocks.update.mockResolvedValue({ id: 'gr1' });
      renderAt('/goods-receipts');
      fireEvent.click(screen.getByRole('button', { name: /edit/i }));
      fireEvent.change(screen.getByLabelText('Received quantity, line 1'), { target: { value: '0.2512' } });
      fireEvent.change(screen.getByLabelText('Purchase rate, line 1'), { target: { value: '4.6561' } });
      fireEvent.click(screen.getByRole('button', { name: 'Update Draft' }));
      if (guestHouse) {
        await waitFor(() => expect(mocks.update).toHaveBeenCalled());
        expect(JSON.stringify(mocks.update.mock.calls.at(-1))).toMatch(/"quantity":0\.2512.*"purchaseRate":4\.6561/);
      } else {
        await waitFor(() => expect(screen.getByLabelText('Received quantity, line 1').className).toContain('border-destructive'));
        expect(mocks.update).not.toHaveBeenCalled();
      }
    } finally {
      mocks.guestHouse = false;
    }
  });

  it('starts from the purchase order when opened with ?fromPo=', async () => {
    mocks.po = {
      id: 'po1', poNumber: 'PO-0007', supplier: 'Acme Foods', shopId: 's1', status: 'CONFIRMED', lifecycleStatus: 'CONFIRMED',
      items: [{ productId: 'p1', orderQty: 5, rate: 500 }], receiptProgress: [{ productId: 'p1', remainingQty: 3 }],
    };
    mocks.poList = [mocks.po];
    renderAt('/goods-receipts/new?fromPo=po1');
    await waitFor(() => expect(screen.getByLabelText('Supplier Name *')).toHaveValue('Acme Foods'));
    expect(screen.getByLabelText('Purchase rate, line 1')).toHaveValue(500);
  });

  const confirmedPo = () => ({
    id: 'po9', poNumber: 'PO-0009', supplier: 'Acme Foods', shopId: 's1', status: 'CONFIRMED', lifecycleStatus: 'CONFIRMED',
    items: [{ productId: 'p1', orderQty: 12, rate: 495 }], receiptProgress: [{ productId: 'p1', remainingQty: 12 }],
  });
  const editor = () => within(screen.getByTestId('goods-receipt-editor'));
  const comboTexts = () => editor().getAllByRole('combobox').map((c) => (c instanceof HTMLInputElement ? c.value : c.textContent?.trim()));
  const lineInputs = () => [...screen.getByTestId('goods-receipt-editor').querySelectorAll('tbody tr')][0].querySelectorAll('input:not([role="combobox"])');

  it('fills every detail of an accepted PO: plant, PO, supplier, product, quantity, unit, rate and storage area', async () => {
    mocks.po = confirmedPo();
    mocks.poList = [mocks.po];
    renderAt('/goods-receipts/new?fromPo=po9');
    await waitFor(() => expect(screen.getByLabelText('Supplier Name *')).toHaveValue('Acme Foods'));
    await waitFor(() => expect(comboTexts()).toContain('Main store'));
    expect(comboTexts()).toEqual(expect.arrayContaining(['SH-001 — HQ Store', 'PO-0009 - Acme Foods', 'OIL-01 — Coconut Oil 1L', 'Main store']));
    const [quantity, uom] = lineInputs();
    expect(quantity).toHaveValue(12);
    expect(uom).toHaveValue('unit');
    expect(screen.getByLabelText('Purchase rate, line 1')).toHaveValue(495);
    expect(screen.getByLabelText('Note on printed document')).toHaveValue('Auto-created from PO PO-0009');
  });

  it("fills a PO from another plant even though the receipt's PO list holds a different plant", async () => {
    mocks.po = { ...confirmedPo(), shopId: 's1' };
    mocks.poList = [];
    renderAt('/goods-receipts/new?fromPo=po9');
    await waitFor(() => expect(comboTexts()).toContain('PO-0009 - Acme Foods'));
    expect(screen.getByLabelText('Purchase rate, line 1')).toHaveValue(495);
  });

  it('keeps what the user typed when the PO list refreshes in the background', async () => {
    mocks.po = confirmedPo();
    mocks.poList = [mocks.po];
    renderAt('/goods-receipts/new?fromPo=po9');
    await waitFor(() => expect(comboTexts()).toContain('Main store'));
    fireEvent.change(screen.getByPlaceholderText('Batch no.'), { target: { value: 'B-777' } });
    fireEvent.change(screen.getByLabelText('Purchase rate, line 1'), { target: { value: '0' } });
    mocks.poList = [{ ...confirmedPo() }]; // a refetch returns new objects
    fireEvent.change(screen.getByLabelText('Supplier reference'), { target: { value: 'INV-55' } });
    await waitFor(() => expect(screen.getByLabelText('Supplier reference')).toHaveValue('INV-55'));
    expect(screen.getByPlaceholderText('Batch no.')).toHaveValue('B-777');
    expect(screen.getByLabelText('Purchase rate, line 1')).toHaveValue(0);
    expect(comboTexts()).toContain('Main store');
  });

  it('saves the PO lines with their rate and storage area', async () => {
    mocks.po = confirmedPo();
    mocks.poList = [mocks.po];
    mocks.create.mockResolvedValueOnce({ ...draft, id: 'gr9', grNumber: 'GR-0009' });
    renderAt('/goods-receipts/new?fromPo=po9');
    await waitFor(() => expect(comboTexts()).toContain('Main store'));
    await act(async () => { fireEvent.click(screen.getByRole('button', { name: 'Save as Draft' })); });
    await waitFor(() => expect(mocks.create).toHaveBeenCalledTimes(1));
    expect(mocks.create).toHaveBeenCalledWith(expect.objectContaining({
      shopId: 's1', purchaseOrderId: 'po9', supplierName: 'Acme Foods', receiptSource: 'PURCHASE_ORDER',
      items: [expect.objectContaining({ productId: 'p1', quantity: 12, uom: 'unit', purchaseRate: 495, storageLocationId: 'loc1' })],
    }));
  });
});

describe('Receive stock: validation and saving', () => {
  beforeEach(() => { vi.clearAllMocks(); setReceipts([]); mocks.po = undefined; mocks.poList = []; mocks.detail = undefined; });

  it('blocks saving without a supplier or product and calls no API', async () => {
    renderAt('/goods-receipts/new');
    await act(async () => { fireEvent.click(screen.getByRole('button', { name: 'Save as Draft' })); });
    expect(await screen.findByText('Supplier name is required')).toBeInTheDocument();
    expect(mocks.create).not.toHaveBeenCalled();
    expect(mocks.toastSuccess).not.toHaveBeenCalled();
  });

  it('shows the API error and no success message when saving fails', async () => {
    setReceipts([draft]);
    mocks.update.mockRejectedValueOnce({ response: { data: { message: 'Storage location is not in this plant' } } });
    renderAt('/goods-receipts');
    fireEvent.click(screen.getByRole('button', { name: /edit/i }));
    await act(async () => { fireEvent.click(screen.getByRole('button', { name: 'Update Draft' })); });
    await waitFor(() => expect(mocks.update).toHaveBeenCalledTimes(1));
    expect(mocks.toastError).toHaveBeenCalled();
    expect(mocks.toastSuccess).not.toHaveBeenCalled();
    expect(mocks.post).not.toHaveBeenCalled();
  });

  it('Save & Post saves the draft and then posts it once', async () => {
    setReceipts([draft]);
    mocks.update.mockResolvedValueOnce(draft);
    mocks.post.mockResolvedValueOnce({ ...draft, status: 'POSTED' });
    renderAt('/goods-receipts');
    fireEvent.click(screen.getByRole('button', { name: /edit/i }));
    await act(async () => { fireEvent.click(screen.getByRole('button', { name: 'Save & Post' })); });
    await waitFor(() => expect(mocks.post).toHaveBeenCalledWith({ id: 'gr1', idempotencyKey: expect.any(String) }));
    expect(mocks.update).toHaveBeenCalledTimes(1);
    expect(mocks.update).toHaveBeenCalledWith(expect.objectContaining({ id: 'gr1', shopId: 's1', items: [expect.objectContaining({ productId: 'p1', purchaseRate: 520, storageLocationId: 'loc1' })] }));
    expect(mocks.toastSuccess).toHaveBeenCalledWith('Goods receipt posted — warehouse stock updated');
  });

  it('a double click on Save & Post saves and posts only once', async () => {
    setReceipts([draft]);
    let release: (value: unknown) => void = () => {};
    mocks.update.mockReturnValueOnce(new Promise((resolve) => { release = resolve; }));
    mocks.post.mockResolvedValueOnce({ ...draft, status: 'POSTED' });
    renderAt('/goods-receipts');
    fireEvent.click(screen.getByRole('button', { name: /edit/i }));
    const button = screen.getByRole('button', { name: 'Save & Post' });
    await act(async () => { fireEvent.click(button); fireEvent.click(button); });
    await act(async () => { release(draft); });
    await waitFor(() => expect(mocks.post).toHaveBeenCalledTimes(1));
    expect(mocks.update).toHaveBeenCalledTimes(1);
  });

  it('an equal receipt entered after a cancelled one is a new receipt, also when the first answer got lost', async () => {
    const stored = 'softdigit:draft::u1:goods-receipt';
    const typed = JSON.stringify({
      savedAt: '2026-11-20T05:00:00.000Z',
      value: {
        receivingPlantId: 's1',
        form: {
          supplierName: 'Acme Foods', grDate: '2026-11-20', purchaseOrderId: '', receiptType: 'FULL', receiptSource: 'OUTSIDE', inwardShift: '', supplierRef: 'INV-9', remarks: '',
          items: [{ productId: 'p1', quantity: 2, uom: 'unit', purchaseRate: 520, batchNumber: 'B1', serialNumber: '', expiryDate: '2027-01-01', storageLocationId: 'loc1' }],
        },
      },
    });
    const save = async (count: number) => {
      await waitFor(() => expect(screen.getByLabelText('Supplier Name *')).toHaveValue('Acme Foods'));
      await act(async () => { fireEvent.click(screen.getByRole('button', { name: 'Save as Draft' })); });
      await waitFor(() => expect(mocks.create).toHaveBeenCalledTimes(count));
    };
    try {
      localStorage.setItem(stored, typed);
      mocks.create.mockRejectedValueOnce(new Error('Network Error')).mockRejectedValueOnce(new Error('Network Error')).mockResolvedValueOnce(draft);
      renderAt('/goods-receipts/new');
      await save(1);
      await save(2);
      fireEvent.click(screen.getByRole('button', { name: 'Cancel' }));
      fireEvent.click(await screen.findByRole('button', { name: 'Yes, discard' }));
      await waitFor(() => expect(screen.getByTestId('where')).toHaveTextContent(/^\/goods-receipts$/));

      localStorage.setItem(stored, typed);
      fireEvent.click(screen.getByTestId('gr-top-new-receipt'));
      await save(3);
      const [first, retried, second] = mocks.create.mock.calls.map(([body]) => body);
      expect(retried).toEqual(first);
      expect({ ...second, idempotencyKey: first.idempotencyKey }).toEqual(first);
      expect(second.idempotencyKey).not.toBe(first.idempotencyKey);
    } finally {
      localStorage.removeItem(stored);
    }
  });

  it('keeps the same post key when a failed post is retried', async () => {
    setReceipts([draft]);
    mocks.update.mockResolvedValue(draft);
    mocks.post.mockRejectedValueOnce({ response: { data: { message: 'Network timeout' } } }).mockResolvedValueOnce({ ...draft, status: 'POSTED' });
    renderAt('/goods-receipts');
    fireEvent.click(screen.getByRole('button', { name: /edit/i }));
    await act(async () => { fireEvent.click(screen.getByRole('button', { name: 'Save & Post' })); });
    await waitFor(() => expect(mocks.post).toHaveBeenCalledTimes(1));
    await act(async () => { fireEvent.click(screen.getByRole('button', { name: 'Save & Post' })); });
    await waitFor(() => expect(mocks.post).toHaveBeenCalledTimes(2));
    expect(mocks.post.mock.calls[1][0].idempotencyKey).toBe(mocks.post.mock.calls[0][0].idempotencyKey);
  });
  it('takes one serial per unit for a serialised product, and saves them with the line (B3.7a)', async () => {
    const plain = mocks.products;
    mocks.products = { items: [{ ...plain.items[0], isSerialised: true } as (typeof plain.items)[number]] };
    try {
      setReceipts([{ ...draft, items: [{ ...draft.items[0], serialNumbers: ['SN-1'] }] }]);
      mocks.update.mockResolvedValueOnce(draft);
      renderAt('/goods-receipts');
      fireEvent.click(screen.getByRole('button', { name: /edit/i }));
      const serials = screen.getByLabelText('Serial numbers, line 1');
      expect(serials).toHaveValue('SN-1');
      expect(screen.getByTestId('serial-count-0')).toHaveTextContent('1 of 2');
      expect(screen.queryByLabelText('Serial number, line 1')).toBeNull();
      fireEvent.change(serials, { target: { value: 'SN-1\n SN-2 \n' } });
      expect(screen.getByTestId('serial-count-0')).toHaveTextContent('2 of 2');
      await act(async () => { fireEvent.click(screen.getByRole('button', { name: 'Update Draft' })); });
      await waitFor(() => expect(mocks.update).toHaveBeenCalledTimes(1));
      expect(mocks.update.mock.calls[0][0].items[0].serialNumbers).toEqual(['SN-1', 'SN-2']);
    } finally {
      mocks.products = plain;
    }
  });
});

describe('Receive stock: viewing a posted receipt', () => {
  beforeEach(() => { vi.clearAllMocks(); mocks.po = undefined; mocks.poList = []; });
  afterEach(() => { mocks.detail = undefined; });

  it('keeps stock actions and shows no supplier bill panel or bill buttons even when the receipt has a bill (billing lives in Accounting)', () => {
    const posted = { ...draft, status: 'POSTED', supplierBills: [{ id: 'b1', billNumber: 'BILL-1', billDate: '2026-11-21T00:00:00.000Z', status: 'POSTED', totalValue: 1040 }] };
    setReceipts([posted]);
    mocks.detail = posted;
    renderAt('/goods-receipts?record=gr1');
    const dialog = within(screen.getByRole('dialog'));
    expect(dialog.getByRole('button', { name: 'Create Return' })).toBeInTheDocument();
    expect(dialog.queryByText('Supplier bills')).toBeNull();
    expect(dialog.queryByRole('button', { name: /^(Create|View) bill$/ })).toBeNull();
  });
});

function setReceipts(items: unknown[]) {
  mocks.receiptPage = { items, meta: { total: items.length, page: 1, limit: 10, totalPages: 1 } };
}

describe('Receive stock: comments on a new receipt', () => {
  const po = {
    id: 'po9', poNumber: 'PO-0009', supplier: 'Acme Foods', shopId: 's1', status: 'CONFIRMED', lifecycleStatus: 'CONFIRMED',
    items: [{ productId: 'p1', orderQty: 12, rate: 495 }], receiptProgress: [{ productId: 'p1', remainingQty: 12 }],
  };
  const fill = async (note: string) => {
    mocks.po = po;
    mocks.poList = [po];
    renderAt('/goods-receipts/new?fromPo=po9');
    await waitFor(() => expect(screen.getByLabelText('Supplier Name *')).toHaveValue('Acme Foods'));
    fireEvent.change(screen.getByLabelText('Comment'), { target: { value: note } });
  };
  const click = (name: string) => act(async () => { fireEvent.click(screen.getByRole('button', { name })); });

  beforeEach(() => {
    vi.clearAllMocks();
    setReceipts([]);
    mocks.detail = undefined;
    mocks.create.mockResolvedValue({ ...draft, id: 'gr9' });
    mocks.update.mockResolvedValue({ ...draft, id: 'gr9' });
    postComment.mockResolvedValue({ sent: true, failed: 0 });
  });

  it('sends the comment with the new receipt before leaving the page', async () => {
    let finish: (value: unknown) => void = () => undefined;
    postComment.mockReturnValue(new Promise((resolve) => (finish = resolve)));
    await fill('Two boxes wet');
    await click('Save as Draft');
    await waitFor(() => expect(postComment).toHaveBeenCalledWith('goods-receipts', 'gr9', expect.objectContaining({ body: 'Two boxes wet' }), expect.any(Function)));
    expect(screen.getByTestId('where')).toHaveTextContent('/goods-receipts/new');
    await act(async () => finish({ sent: true, failed: 0 }));
    await waitFor(() => expect(screen.getByTestId('where')).toHaveTextContent(/^\/goods-receipts$/));
  });

  it('sends it once when posting fails and is tried again', async () => {
    mocks.post.mockRejectedValueOnce(new Error('No open period'));
    mocks.post.mockResolvedValueOnce({ ...draft, id: 'gr9', status: 'POSTED' });
    await fill('Two boxes wet');
    await click('Save & Post');
    await waitFor(() => expect(mocks.post).toHaveBeenCalledTimes(1));
    expect(screen.queryByLabelText('Comment')).not.toBeInTheDocument();
    await click('Save & Post');
    await waitFor(() => expect(mocks.post).toHaveBeenCalledTimes(2));
    expect(postComment).toHaveBeenCalledTimes(1);
  });

  it('shows no comment box when editing a saved receipt', () => {
    setReceipts([draft]);
    renderAt('/goods-receipts');
    fireEvent.click(screen.getByRole('button', { name: /edit/i }));
    expect(screen.getByTestId('goods-receipt-editor')).toBeInTheDocument();
    expect(screen.queryByLabelText('Comment')).not.toBeInTheDocument();
  });
});

describe('Receive stock: a row of the list', () => {
  beforeEach(() => { vi.clearAllMocks(); setReceipts([draft]); mocks.po = undefined; mocks.poList = []; mocks.detail = undefined; });
  afterEach(() => { mocks.detail = undefined; });

  const row = () => within(screen.getByRole('row', { name: /GR-0001/ }));

  it.each([
    ['a plain cell of the row', () => row().getByText('Acme Foods')],
    ['the View button', () => row().getByRole('button', { name: 'View GR-0001' })],
  ])('opens the receipt from %s', async (_, find) => {
    renderAt('/goods-receipts');
    expect(screen.queryByRole('dialog')).toBeNull();
    fireEvent.click(find());
    expect(within(await screen.findByRole('dialog')).getByTestId('comments-panel')).toHaveTextContent('goods-receipts:gr1');
  });

  it('leaves the Delete button to its own job', async () => {
    renderAt('/goods-receipts');
    fireEvent.click(row().getByRole('button', { name: 'Delete GR-0001' }));
    expect(await screen.findByRole('alertdialog')).toBeInTheDocument();
    expect(screen.queryByTestId('comments-panel')).toBeNull();
  });
});
