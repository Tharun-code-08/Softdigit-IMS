import { beforeEach, expect, it, vi } from 'vitest';

type Sent = { headers?: Record<string, string> };
const mocks = vi.hoisted(() => ({
  get: vi.fn<(path: string, config?: Sent) => Promise<{ data: unknown }>>(),
  post: vi.fn<(path: string, body?: unknown, config?: Sent) => Promise<{ data: unknown }>>(),
}));
vi.mock('@/api/client', () => ({ api: { get: mocks.get, post: mocks.post } }));
vi.mock('expo-router', () => ({ useIsFocused: () => true }));
vi.mock('@/hooks/use-shop-scope', () => ({ useShopScope: () => ({ shops: [] }) }));

import { postEwayBill, readEwayBill } from './use-eway-bills';

const from = { invoiceId: 'i1' };
const body = { transportMode: 'ROAD' as const, distanceKm: 40 };

beforeEach(() => {
  vi.clearAllMocks();
  mocks.get.mockResolvedValue({ data: { data: { id: 'e1' } } });
  mocks.post.mockResolvedValue({ data: { data: { id: 'e1' } } });
});

it('makes an e-way bill in the shop of its document, under the same key and with the same contents each time', async () => {
  await postEwayBill({ from, body, shopId: 'town' }, 'key-1');
  expect(mocks.post.mock.calls).toEqual([['/eway-bills/from-invoice', { invoiceId: 'i1', transportMode: 'ROAD', distanceKm: 40 }, { headers: { 'X-Shop-Id': 'town', 'X-Idempotency-Key': 'key-1' } }]]);
});

it('sends one that was kept without its shop as from the home shop, wherever the person works by now', async () => {
  await postEwayBill({ from, body }, 'key-1');
  expect(mocks.post.mock.calls[0][2]?.headers).toMatchObject({ 'X-Shop-Id': 'none' });
});

it('looks for one in its own shop, and without a shop in the home shop', async () => {
  await readEwayBill('e1', 'town');
  await readEwayBill('e1', null);
  expect(mocks.get.mock.calls.map(([path, config]) => [path, config?.headers])).toEqual([['/eway-bills/e1', { 'X-Shop-Id': 'town' }], ['/eway-bills/e1', { 'X-Shop-Id': 'none' }]]);
});
