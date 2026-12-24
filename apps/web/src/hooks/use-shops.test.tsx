import type { ReactNode } from 'react';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { act, renderHook, waitFor } from '@testing-library/react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { useEmployeeShops } from './use-employees';
import { useCreateShop, useDeleteShop, useUpdateShop } from './use-shops';

const api = vi.hoisted(() => ({ get: vi.fn(), post: vi.fn(), patch: vi.fn(), delete: vi.fn() }));
vi.mock('@/api/client', () => ({ api }));

let names: string[];
const ok = (data: unknown) => ({ data: { success: true, data } });

function openHooks() {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  const wrapper = ({ children }: { children: ReactNode }) => <QueryClientProvider client={client}>{children}</QueryClientProvider>;
  return renderHook(() => ({ ofStaffForm: useEmployeeShops(), create: useCreateShop(), update: useUpdateShop(), remove: useDeleteShop() }), { wrapper }).result;
}
type Hooks = ReturnType<typeof openHooks>['current'];

beforeEach(() => {
  vi.clearAllMocks();
  names = ['Main shop'];
  api.get.mockImplementation(async (url: string) => {
    if (url === '/employees/shops') return ok(names.map((shopName, index) => ({ id: `s${index}`, shopNumber: `S${index}`, shopName })));
    throw new Error(`no answer for ${url}`);
  });
  for (const change of [api.post, api.patch, api.delete]) change.mockResolvedValue(ok({ id: 's0' }));
});

describe('the locations of the staff form', () => {
  it.each<[string, (hooks: Hooks) => Promise<unknown>]>([
    ['added', ({ create }) => create.mutateAsync({ shopNumber: 'S1', shopName: 'Harbour', address: '', contactPerson: '', mobile: '', email: '' })],
    ['changed', ({ update }) => update.mutateAsync({ id: 's0', shopName: 'Harbour' })],
    ['deleted', ({ remove }) => remove.mutateAsync('s0')],
  ])('are read again as soon as a location was %s', async (_, change) => {
    const hooks = openHooks();
    const shown = () => hooks.current.ofStaffForm.data?.map(({ shopName }) => shopName);
    await waitFor(() => expect(shown()).toEqual(['Main shop']));
    names = ['Harbour'];
    await act(async () => { await change(hooks.current); });
    await waitFor(() => expect(shown()).toEqual(['Harbour']));
  });
});
