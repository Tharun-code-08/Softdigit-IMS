import { beforeEach, describe, expect, it, vi } from 'vitest';
import { renderHook, waitFor } from '@testing-library/react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import type { ReactNode } from 'react';
import { fetchTotalsTemplate, useCheckTotals, useOpeningTotals, useSaveTotals, useSetTotals } from './use-opening-totals';
import { useConfirmPayChange, usePayChanges, useRefusePayChange } from './use-pay-changes';

const api = vi.hoisted(() => ({ get: vi.fn(), post: vi.fn(), put: vi.fn() }));
vi.mock('@/api/client', () => ({ api }));

const ok = (data: unknown) => ({ data: { success: true, data, meta: {} } });
const refusal = (status: number, code: string) => ({ response: { status, data: { success: false, error: { code, message: 'x' } } } });

let client: QueryClient;
const use = <T,>(hook: () => T) =>
  renderHook(hook, { wrapper: ({ children }: { children: ReactNode }) => <QueryClientProvider client={client}>{children}</QueryClientProvider> }).result;
/** The lists that are read again after a change. */
const readAgain = () => vi.mocked(client.invalidateQueries).mock.calls.map(([filter]) => filter!.queryKey![0]).sort();

beforeEach(() => {
  vi.clearAllMocks();
  client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  vi.spyOn(client, 'invalidateQueries');
});

describe('changes that wait for the Owner', () => {
  it.each([['PAYROLL_OFF', 403], ['NOT_FOUND', 404]])('there is no list when the answer is %s', async (code, status) => {
    api.get.mockRejectedValue(refusal(status, code));
    const list = use(() => usePayChanges());
    await waitFor(() => expect(list.current.isSuccess).toBe(true));
    expect(list.current.data).toBeNull();
  });

  it('another refusal is a failure, and nothing is asked while it is not enabled', async () => {
    api.get.mockRejectedValue(refusal(403, 'OWNER_ONLY'));
    use(() => usePayChanges(false));
    expect(api.get).not.toHaveBeenCalled();
    const list = use(() => usePayChanges());
    await waitFor(() => expect(list.current.isError).toBe(true));
  });

  it('the yes has what the Owner saw, the no has its reason, and what depends on them is read again', async () => {
    api.post.mockResolvedValue(ok({ waiting: [] }));
    await use(() => useConfirmPayChange()).current.mutateAsync({ id: 'c1', seen: 's1' });
    expect(api.post).toHaveBeenLastCalledWith('/payroll/changes/c1/confirm', { seen: 's1' });
    expect(readAgain()).toEqual(['employees', 'hr-history', 'hr-home', 'payroll']);
    await use(() => useRefusePayChange()).current.mutateAsync({ id: 'c1', reason: 'Too early' });
    expect(api.post).toHaveBeenLastCalledWith('/payroll/changes/c1/refuse', { reason: 'Too early' });
  });

  it('the list is read again after a refusal too, because somebody else may have decided', async () => {
    api.post.mockRejectedValue(refusal(409, 'CHANGE_DECIDED'));
    await expect(use(() => useConfirmPayChange()).current.mutateAsync({ id: 'c1', seen: null })).rejects.toBeTruthy();
    expect(readAgain()).toContain('payroll');
  });
});

describe('opening totals', () => {
  const file = new File(['x'], 'totals.xlsx');
  const sent = () => Object.fromEntries([...(api.post.mock.lastCall![1] as FormData).entries()].map(([name, value]) => [name, value instanceof File ? value.name : value]));

  it('are asked for by the first month, all of them or the missing ones', async () => {
    api.get.mockResolvedValue(ok({ people: [] }));
    const all = use(() => useOpeningTotals({ firstMonth: '', onlyMissing: false }));
    await waitFor(() => expect(all.current.isSuccess).toBe(true));
    expect(api.get).toHaveBeenLastCalledWith('/payroll/opening-totals', { params: {} });
    const missing = use(() => useOpeningTotals({ firstMonth: '2027-01', onlyMissing: true }));
    await waitFor(() => expect(missing.current.isSuccess).toBe(true));
    expect(api.get).toHaveBeenLastCalledWith('/payroll/opening-totals', { params: { firstMonth: '2027-01', show: 'missing' } });
  });

  it('the template, the check and the save name the first month', async () => {
    api.get.mockResolvedValue({ data: new Blob() });
    await fetchTotalsTemplate('2027-01');
    expect(api.get).toHaveBeenCalledWith('/payroll/opening-totals/template', { responseType: 'blob', params: { firstMonth: '2027-01' } });
    api.post.mockResolvedValue(ok({ people: 1, changed: 1 }));
    await use(() => useCheckTotals('2027-01')).current.mutateAsync(file);
    expect([api.post.mock.lastCall![0], sent()]).toEqual(['/payroll/opening-totals/check', { firstMonth: '2027-01', file: 'totals.xlsx' }]);
    await use(() => useSaveTotals('2027-01')).current.mutateAsync({ file, checked: 'c', key: 'k' });
    expect([api.post.mock.lastCall![0], sent()]).toEqual(['/payroll/opening-totals/save', { firstMonth: '2027-01', checked: 'c', key: 'k', file: 'totals.xlsx' }]);
    expect(readAgain()).toEqual(['hr-history', 'payroll']);
  });

  it('of one person are sent with every field and the version', async () => {
    api.put.mockResolvedValue(ok({}));
    const totals = { firstMonth: '2027-01', pay: '162000', payWithoutBonus: '150000', incomeTax: '0', lastYearPay: null, ptFirstHalf: '690', ptSecondHalf: null, version: 0 };
    await use(() => useSetTotals('e1')).current.mutateAsync(totals);
    expect(api.put).toHaveBeenCalledWith('/payroll/employees/e1/opening-totals', totals);
    expect(readAgain()).toEqual(['hr-history', 'payroll']);
  });
});
