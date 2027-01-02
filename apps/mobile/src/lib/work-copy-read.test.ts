import { beforeEach, describe, expect, it, vi } from 'vitest';

const h = vi.hoisted(() => ({
  phone: new Map<string, string>(),
  get: vi.fn<(path: string, config?: { params?: Record<string, unknown> }) => Promise<{ data: unknown }>>(),
}));
vi.mock('@react-native-async-storage/async-storage', () => ({
  default: {
    getItem: async (key: string) => h.phone.get(key) ?? null,
    setItem: async (key: string, value: string) => void h.phone.set(key, value),
    removeItem: async (key: string) => void h.phone.delete(key),
    getAllKeys: async () => [...h.phone.keys()],
  },
}));
vi.mock('@/api/client', () => ({ api: { get: h.get } }));

import { useAuthStore, type AuthUser } from '@/store/authStore';
import { updateWorkCopy } from './work-copy-read';
import { workCopy } from './work-copy-store';

const user: AuthUser = { id: 'me', email: null, name: 'Me', role: 'OWNER', shopId: 'main', companyId: 'A', permissions: [] };
const on = { usable: true, label: '', config: {} };
const modules = Object.fromEntries(['products', 'storage-locations', 'goods-receipts', 'goods-issues', 'purchase-orders', 'suppliers'].map((name) => [name, on]));
const settings = { modules, serverCan: ['barcode-units', 'orders-to-receive'] };
const noAnswer = Object.assign(new Error('Network Error'), { isAxiosError: true });
const refused = (status: number) => Object.assign(new Error('no'), { isAxiosError: true, response: { status, data: {} } });

type Params = Record<string, unknown>;
const pageOf = (rows: unknown[], page = 1, totalPages = 1) => ({ data: rows, meta: { page, limit: 500, total: rows.length * totalPages, totalPages } });
let answers: Record<string, (params: Params) => unknown>;
const asked = () => h.get.mock.calls.map(([path, config]): [string, Record<string, unknown>] => [path, config?.params ?? {}]);
const ids = () => workCopy.get('products')?.rows.map(({ id }) => id);

beforeEach(async () => {
  h.phone.clear();
  await workCopy.forget();
  useAuthStore.getState().setSession('a', 'r', user);
  answers = {
    '/products': ({ page = 1 }) => pageOf([{ id: `p${String(page)}` }], Number(page), 2),
    '/barcodes': () => ({ success: true, data: { items: [{ barcode: '890', productId: 'p1', uomId: 'u', unit: { code: 'BOX', factor: 12 } }], page: 1, limit: 500, total: 1 } }),
    '/storage-locations': () => ({ data: [{ id: 'bin', shopId: 'main', code: 'B', name: 'Bin', isActive: true }] }),
    '/purchase-orders': () => pageOf([{ id: 'o1', lifecycleStatus: 'CONFIRMED' }]),
    '/suppliers': () => ({ data: [{ id: 's1', supplierName: 'Sri' }], meta: { hasMore: false, nextCursor: null } }),
  };
  h.get.mockReset();
  h.get.mockImplementation(async (path, config) => ({ data: answers[path](config?.params ?? {}) }));
});

describe('bringing the work copy up to date', () => {
  it('asks for every page of every part, one after the other, and then for nothing until something is old', async () => {
    await updateWorkCopy({ user, settings });
    expect(asked()).toEqual([
      ['/products', { is_active: true, limit: 500 }], ['/products', { is_active: true, limit: 500, page: 2 }], ['/barcodes', { limit: 500 }], ['/storage-locations', {}],
      ['/purchase-orders', { lifecycle: 'TO_RECEIVE', limit: 100 }], ['/suppliers', { is_active: 'true', take: 100 }],
    ]);
    expect([ids(), workCopy.get('codes')?.rows, workCopy.get('places')?.rows[0].id, workCopy.get('orders')?.rows[0].id, workCopy.get('suppliers')?.rows[0].supplierName]).toEqual([['p1', 'p2'], [{ code: '890', productId: 'p1', pack: { code: 'BOX', factor: 12 } }], 'bin', 'o1', 'Sri']);
    h.get.mockClear();
    await updateWorkCopy({ user, settings });
    expect(asked()).toEqual([]);
    await workCopy.markOld('orders');
    await updateWorkCopy({ user, settings });
    expect(asked().map(([path]) => path)).toEqual(['/purchase-orders']);
    await updateWorkCopy({ user, settings, parts: ['places'], isAsked: true });
    expect(asked().map(([path]) => path)).toEqual(['/purchase-orders', '/storage-locations']);
  });

  it('asks an older server for both states of an order, and takes the later answer about one', async () => {
    answers['/purchase-orders'] = ({ lifecycle }) => pageOf([{ id: 'o1', lifecycleStatus: lifecycle }, { id: String(lifecycle), lifecycleStatus: lifecycle }]);
    await updateWorkCopy({ user, settings: { modules }, parts: ['orders'] });
    expect(asked().map(([, params]) => params.lifecycle)).toEqual(['CONFIRMED', 'PARTIALLY_RECEIVED']);
    expect(workCopy.get('orders')?.rows.map(({ id, lifecycleStatus }) => `${id} ${lifecycleStatus}`).sort()).toEqual(['CONFIRMED CONFIRMED', 'PARTIALLY_RECEIVED PARTIALLY_RECEIVED', 'o1 PARTIALLY_RECEIVED']);
  });

  it('leaves a part as it was when a page of it does not come', async () => {
    await updateWorkCopy({ user, settings, parts: ['products'] });
    h.get.mockResolvedValueOnce({ data: pageOf([{ id: 'new' }], 1, 2) }).mockRejectedValueOnce(noAnswer);
    await expect(updateWorkCopy({ user, settings, parts: ['products'], isAsked: true })).rejects.toBe(noAnswer);
    expect(ids()).toEqual(['p1', 'p2']);
  });

  it('takes away what the person may not have any more, and goes on with the rest', async () => {
    await updateWorkCopy({ user, settings });
    h.get.mockImplementation(async (path, config) => {
      if (path === '/products') throw refused(403);
      return { data: answers[path](config?.params ?? {}) };
    });
    const without = { ...settings, modules: { ...modules, suppliers: { ...on, usable: false } } };
    h.get.mockClear();
    await updateWorkCopy({ user, settings: without, isAsked: true });
    expect([workCopy.get('products'), workCopy.get('suppliers')]).toEqual([undefined, undefined]);
    expect(asked().map(([path]) => path)).toEqual(['/products', '/barcodes', '/storage-locations', '/purchase-orders']);
    expect([...h.phone.keys()].filter((key) => /products|suppliers/.test(key))).toEqual([]);
  });

  it('reads the other parts when the server fails at one, which stays as it was, and says so at the end', async () => {
    await updateWorkCopy({ user, settings });
    const fault = refused(500);
    h.get.mockClear();
    h.get.mockImplementation(async (path, config) => {
      if (path === '/barcodes') throw fault;
      return { data: answers[path](config?.params ?? {}) };
    });
    await expect(updateWorkCopy({ user, settings, isAsked: true })).rejects.toBe(fault);
    expect([asked().at(-1)?.[0], workCopy.get('codes')?.rows.length]).toEqual(['/suppliers', 1]);
  });

  it.each([['no answer', noAnswer], ['the end of the sign-in', refused(401)], ['too many questions', refused(429)]])('asks for nothing more after %s', async (_what, problem) => {
    h.get.mockRejectedValue(problem);
    await expect(updateWorkCopy({ user, settings })).rejects.toBe(problem);
    expect(asked()).toHaveLength(1);
  });

  it('reads a part once more when something of it was changed on this phone meanwhile', async () => {
    let isFirst = true;
    answers['/barcodes'] = () => {
      if (isFirst) void workCopy.markOld('codes');
      const rows = isFirst ? [] : [{ barcode: '891', productId: 'p1' }];
      isFirst = false;
      return { data: { items: rows, page: 1, limit: 500, total: rows.length } };
    };
    await updateWorkCopy({ user, settings, parts: ['codes'] });
    expect([workCopy.get('codes')?.rows.map(({ code }) => code), workCopy.isNew('codes')]).toEqual([['891'], true]);
  });

  it('writes nothing for somebody who has signed out meanwhile, and asks for nothing more', async () => {
    answers['/products'] = () => {
      useAuthStore.getState().setSession('a', 'r', { ...user, id: 'next' });
      return pageOf([{ id: 'p1' }]);
    };
    await updateWorkCopy({ user, settings });
    expect([asked().length, h.phone.size]).toEqual([1, 0]);
    // What was asked for them, and has waited, is not asked for the next person.
    await updateWorkCopy({ user, settings });
    expect(asked()).toHaveLength(1);
  });
});
