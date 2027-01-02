import { beforeEach, describe, expect, it, vi } from 'vitest';

type Sent = { headers?: Record<string, string>; params?: Record<string, unknown> };
const h = vi.hoisted(() => ({
  phone: new Map<string, string>(),
  get: vi.fn<(path: string, config?: Sent) => Promise<{ data: unknown }>>(),
  post: vi.fn<(path: string, body?: unknown, config?: Sent) => Promise<{ data: unknown }>>(),
}));
vi.mock('@react-native-async-storage/async-storage', () => ({
  default: {
    getItem: async (key: string) => h.phone.get(key) ?? null,
    setItem: async (key: string, value: string) => void h.phone.set(key, value),
    removeItem: async (key: string) => void h.phone.delete(key),
    getAllKeys: async () => [...h.phone.keys()],
  },
}));
vi.mock('@react-native-community/netinfo', () => ({ default: { addEventListener: vi.fn() } }));
vi.mock('react-native', () => ({ AppState: { currentState: 'active', addEventListener: vi.fn() } }));
vi.mock('expo-router', () => ({ useIsFocused: () => true }));
vi.mock('@/lib/save-key', () => ({ newSaveKey: () => 'new-key' }));
vi.mock('@/api/client', () => ({ api: { get: h.get, post: h.post, delete: vi.fn(async () => ({ data: {} })) } }));

import { removeBarcode, scanForDocument } from '@/hooks/use-barcodes';
import { postGoodsReceipt } from '@/hooks/use-goods-receipts';
import type { MobileConfig } from '@/hooks/use-mobile-config';
import { fetchProductFacts } from '@/hooks/use-product-facts';
import { queryClient } from '@/lib/query-client';
import { addToReceipt, leftOnOrder, minusWaiting, orderLaidOver, receiptBody, emptyReceipt, waitingOnPhone } from '@/lib/receipt-form';
import { createWarehouseIntent, QueuedOfflineError, queuedDocuments, syncWarehouseQueue } from '@/lib/warehouse-queue';
import { updateWorkCopy } from '@/lib/work-copy-read';
import { workCopy } from '@/lib/work-copy-store';
import { useAuthStore, type AuthUser } from '@/store/authStore';

const user: AuthUser = { id: 'me', email: null, name: 'Me', role: 'OWNER', shopId: 'main', homeShopId: 'main', companyId: 'A', permissions: [] };
const on = { usable: true, label: '', config: {} };
const modules = Object.fromEntries(['products', 'storage-locations', 'goods-receipts', 'purchase-orders', 'suppliers'].map((name) => [name, on]));
const settings: MobileConfig = { version: 1, modules, serverCan: ['barcode-units', 'orders-to-receive'] };
const noAnswer = Object.assign(new Error('Network Error'), { isAxiosError: true });
const pen = { id: 'pen', productCode: 'PEN-1', description: 'Blue pen', uom: 'PCS', category: 'Office', purchasePrice: 4, sellingPrice: 6, isActive: true, isSerialised: false, isTemplate: false, expiryTracking: 'NONE', stockByShop: {}, plants: [{ shopId: 'main', minStockLevel: 0 }] };

let hasSignal: boolean;
let arrived: number;
const order = () => ({
  id: 'o1', poNumber: 'PO-1', poDate: '2027-01-01', shopId: 'main', supplier: 'Sri', status: 'CONFIRMED', lifecycleStatus: arrived > 0 ? 'PARTIALLY_RECEIVED' : 'CONFIRMED', remarks: null,
  items: [{ productId: 'pen', orderQty: 24, rate: 4, lineDescription: null, product: { productCode: 'PEN-1', description: 'Blue pen', uom: 'PCS' } }], receiptProgress: [{ productId: 'pen', receivedQty: arrived }],
});
const pageOf = (rows: unknown[]) => ({ data: rows, meta: { page: 1, limit: 500, total: rows.length, totalPages: 1 } });
const atFirst: Record<string, () => unknown> = {
  '/me/config': () => ({ data: settings }),
  '/products': () => pageOf([pen]),
  '/barcodes': () => ({ data: { items: [{ barcode: '890', productId: 'pen', uomId: null, unit: null }, { barcode: '8900', productId: 'pen', uomId: 'u', unit: { code: 'BOX', factor: 12 } }], page: 1, limit: 500, total: 2 } }),
  '/storage-locations': () => ({ data: [{ id: 'bin', shopId: 'main', code: 'B', name: 'Bin', isActive: true }] }),
  '/purchase-orders': () => pageOf([order()]),
  '/suppliers': () => ({ data: [], meta: { hasMore: false, nextCursor: null } }),
  '/barcodes/lookup': () => ({ data: { found: false, barcode: '1', duplicate: false, policy: 'ASK' } }),
};
let answers: Record<string, () => unknown>;
const phoneFirst = { phoneFirst: true } as const;

beforeEach(async () => {
  queryClient.clear();
  h.phone.clear();
  await workCopy.forget();
  hasSignal = true;
  arrived = 0;
  answers = { ...atFirst };
  useAuthStore.setState({ user, isUnconfirmed: false });
  h.get.mockReset();
  h.post.mockReset();
  h.get.mockImplementation(async (path) => {
    const answer = answers[path];
    if (!hasSignal || !answer) throw noAnswer;
    return { data: answer() };
  });
  h.post.mockImplementation(async () => ({ data: { data: { id: 'doc-1', grNumber: 'GR-1' } } }));
  await updateWorkCopy({ user, settings });
  queryClient.setQueryData(['mobile-config', 'me', 'main', 'A'], settings);
  h.get.mockClear();
});

describe('receiving without a signal', () => {
  it('fills in an order from the phone, counts a box and pieces by scanning, and sends the receipt once when the signal is back', async () => {
    hasSignal = false;
    const kept = workCopy.get('orders')!.rows[0];
    const left = async () => minusWaiting(leftOnOrder(kept), waitingOnPhone(await queuedDocuments(), 'o1', []));
    const laid = orderLaidOver(kept, await left());
    let { lines } = laid;
    for (const code of ['8900', '890', '890', '890']) {
      const scan = await scanForDocument(code, 'main', phoneFirst);
      if (scan.kind !== 'add') throw new Error(`${code}: ${scan.kind}`);
      lines = addToReceipt(lines, { productId: scan.product.id, label: '', uom: scan.product.uom, purchaseRate: '4' }, scan.quantity, { order: true, storageLocationId: 'bin' }).lines;
    }
    expect([lines.length, lines[0].quantity]).toEqual([1, '15']);
    const body = receiptBody({ ...emptyReceipt('main', '2027-01-02'), ...laid, lines }, { purchaseOrderId: 'o1', receiptType: 'PARTIAL', defaultLocationId: 'bin', own: [] });
    await expect(createWarehouseIntent('/goods-receipts', { ...body }, 'key-a', { post: true })).rejects.toBeInstanceOf(QueuedOfflineError);
    // A second receipt for the order offers only the rest.
    expect(orderLaidOver(kept, await left()).lines[0].remainingQty).toBe(9);

    hasSignal = true;
    await syncWarehouseQueue();
    await syncWarehouseQueue();
    expect(h.post.mock.calls.map(([path]) => path)).toEqual(['/goods-receipts', '/goods-receipts/doc-1/post']);
    expect(h.post.mock.calls[0][1]).toMatchObject({ purchaseOrderId: 'o1', items: [{ productId: 'pen', quantity: 15, storageLocationId: 'bin' }] });
    // Before the orders are read anew, and after.
    expect(leftOnOrder(workCopy.get('orders')!.rows[0]).get('pen')).toBe(9);
    arrived = 15;
    await updateWorkCopy({ user, settings, parts: ['orders'] });
    expect([leftOnOrder(workCopy.get('orders')!.rows[0]).get('pen'), workCopy.isNew('orders')]).toEqual([9, true]);
  });

  it('of boxes sends the boxes, and takes their pieces off what is still to come, on the phone and after they were sent', async () => {
    answers['/purchase-orders'] = () => pageOf([{ ...order(), items: [{ ...order().items[0], rate: 8.33, entryUom: 'BOX', entryQuantity: 2, entryRate: 100 }] }]);
    await workCopy.markOld('orders');
    await updateWorkCopy({ user, settings, parts: ['orders'] });
    hasSignal = false;
    const kept = workCopy.get('orders')!.rows[0];
    const { lines, ...head } = orderLaidOver(kept);
    const form = { ...emptyReceipt('main', '2027-01-02'), ...head, lines: [{ ...lines[0], quantity: '12' }] };
    const body = receiptBody(form, { purchaseOrderId: 'o1', receiptType: 'PARTIAL', defaultLocationId: 'bin', own: [] });
    expect(body.items).toEqual([{ productId: 'pen', quantity: 1, uom: 'BOX', purchaseRate: 100, storageLocationId: 'bin' }]);
    await expect(createWarehouseIntent('/goods-receipts', { ...body }, 'key-b', { post: true, form })).rejects.toBeInstanceOf(QueuedOfflineError);
    expect([...waitingOnPhone(await queuedDocuments(), 'o1', [])]).toEqual([['pen', 12]]);
    hasSignal = true;
    // The server has the draft, and no answer came to its posting: the boxes still count with their pieces.
    h.post.mockImplementationOnce(async () => ({ data: { data: { id: 'doc-1', grNumber: 'GR-1' } } })).mockRejectedValueOnce(noAnswer);
    await syncWarehouseQueue();
    expect((await queuedDocuments())[0]).toMatchObject({ state: 'pending', documentId: 'doc-1' });
    expect([...waitingOnPhone(await queuedDocuments(), 'o1', [])]).toEqual([['pen', 12]]);
    await syncWarehouseQueue();
    expect((await queuedDocuments())[0]).toMatchObject({ state: 'done', posted: true });
    expect((await queuedDocuments())[0]).not.toHaveProperty('form');
    await vi.waitFor(() => expect(leftOnOrder(workCopy.get('orders')!.rows[0]).get('pen')).toBe(12));
  });

  it('knows that the orders are old once a draft was posted from its own page, also when the answer was lost', async () => {
    await postGoodsReceipt('doc-1', {});
    await vi.waitFor(() => expect(workCopy.isMarkedOld('orders')).toBe(true));
    await updateWorkCopy({ user, settings, parts: ['orders'] });
    expect(workCopy.isMarkedOld('orders')).toBe(false);
    h.post.mockRejectedValueOnce(noAnswer);
    await expect(postGoodsReceipt('doc-1', {})).rejects.toBe(noAnswer);
    await vi.waitFor(() => expect(workCopy.isMarkedOld('orders')).toBe(true));
  });

  it('knows the unit and the rules of a product from the phone', async () => {
    hasSignal = false;
    const facts = await fetchProductFacts(['pen', 'nobody']);
    expect([...facts].map(([id, { uom, expiryTracking }]) => [id, uom, expiryTracking])).toEqual([['pen', 'PCS', 'NONE']]);
  });
});

describe('a scan', () => {
  it('is answered by the phone at once, also with a signal, and the till always asks the server', async () => {
    expect(await scanForDocument(' 8900\n', 'main', phoneFirst)).toMatchObject({ kind: 'add', quantity: 12, product: { id: 'pen' } });
    expect(h.get).not.toHaveBeenCalled();
    await scanForDocument('8900', 'main');
    expect(h.get.mock.calls.map(([path]) => path)).toEqual(['/barcodes/lookup']);
  });

  it('asks the server about a code that the phone does not have, and about all once one was taken away', async () => {
    expect(await scanForDocument('1', 'main', phoneFirst)).toMatchObject({ kind: 'unknown', policy: 'ASK' });
    await removeBarcode('b1');
    await vi.waitFor(() => expect(workCopy.isNew('codes')).toBe(false));
    h.get.mockClear();
    await scanForDocument('890', 'main', phoneFirst);
    expect(h.get).toHaveBeenCalledTimes(1);
    // Without an answer the older copy still counts.
    hasSignal = false;
    expect(await scanForDocument('890', 'main', phoneFirst)).toMatchObject({ kind: 'add', quantity: 1 });
  });

  it('at the till finds no barcode on the phone without a signal, as the price there can be days old', async () => {
    hasSignal = false;
    await expect(scanForDocument('8900', 'main')).rejects.toBe(noAnswer);
  });

  it('of a code that is nowhere does not say that it is unknown, as nobody has been asked', async () => {
    hasSignal = false;
    expect(await scanForDocument('1', 'main', phoneFirst)).toMatchObject({ kind: 'not-here', barcode: '1' });
    await expect(scanForDocument('1', 'main')).rejects.toBe(noAnswer);
  });
});
