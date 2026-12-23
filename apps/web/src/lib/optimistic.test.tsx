import type { ReactNode } from 'react';
import { act, renderHook, waitFor } from '@testing-library/react';
import { QueryClient, QueryClientProvider, useQuery } from '@tanstack/react-query';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import {
  addRow,
  applyOptimistic,
  commitOptimistic,
  countBy,
  mergeKnown,
  patchIn,
  patchObject,
  patchRow,
  removeIn,
  removeRow,
  rollbackOptimistic,
  useOptimisticMutation,
  within,
  withinRow,
} from './optimistic';

const toastError = vi.hoisted(() => vi.fn());
vi.mock('sonner', () => ({ toast: { error: toastError } }));

const a = { id: 'a', name: 'A', isActive: true };
const b = { id: 'b', name: 'B', isActive: true };
let qc: QueryClient;
const wrapper = ({ children }: { children: ReactNode }) => <QueryClientProvider client={qc}>{children}</QueryClientProvider>;
const deferred = <T,>() => {
  let resolve!: (value: T) => void;
  let reject!: (error: Error) => void;
  const promise = new Promise<T>((res, rej) => ((resolve = res), (reject = rej)));
  return { promise, resolve, reject };
};

beforeEach(() => {
  qc = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  toastError.mockClear();
});

describe('updaters by response shape', () => {
  const rename = patchRow('a', { name: 'Z' });
  const z = { ...a, name: 'Z' };

  it('handles a plain array', () => {
    expect(rename([a, b])).toEqual([z, b]);
    expect(removeRow('a')([a, b])).toEqual([b]);
    expect(addRow({ id: 'c' })([a])).toEqual([a, { id: 'c' }]);
  });

  it('handles { data, meta } and keeps the total right', () => {
    const list = { data: [a, b], meta: { total: 12, page: 1 } };
    expect(rename(list)).toEqual({ ...list, data: [z, b] });
    expect(removeRow('a')(list)).toEqual({ data: [b], meta: { total: 11, page: 1 } });
    expect(addRow({ id: 'c' }, 'start')({ data: [a], total: 1 })).toEqual({ data: [{ id: 'c' }, a], total: 2 });
  });

  it('keeps { items, data } in step and counts a removal once', () => {
    expect(removeRow('a')({ items: [a, b], data: [a, b], meta: { total: 2 } })).toEqual({ items: [b], data: [b], meta: { total: 1 } });
  });

  it('handles infinite queries, adding to the first page only', () => {
    const pages = { pages: [{ data: [a] }, { data: [b] }], pageParams: [1, 2] };
    expect(patchRow('b', { name: 'Z' })(pages)).toEqual({ pages: [{ data: [a] }, { data: [{ ...b, name: 'Z' }] }], pageParams: [1, 2] });
    expect(addRow({ id: 'c' }, 'start')(pages)).toEqual({ pages: [{ data: [{ id: 'c' }, a] }, { data: [b] }], pageParams: [1, 2] });
  });

  it('handles one record and settings objects', () => {
    expect(rename(a)).toEqual(z);
    expect(patchObject({ name: 'Z', unknown: 1 })(a)).toEqual(z);
  });

  it('changes lists nested inside rows', () => {
    const rows = [{ id: 'x', values: [a, b] }, { id: 'y', values: [b] }];
    expect(within('values', removeRow('a'))(rows)).toEqual([{ id: 'x', values: [b] }, rows[1]]);
    expect(within('values', removeRow('nope'))(rows)).toBe(rows);
    expect(withinRow('y', 'values', removeRow('b'))(rows)).toEqual([rows[0], { id: 'y', values: [] }]);
  });

  it('finds a row by id in lists kept under other names', () => {
    expect(rename({ keys: [a], limit: 5 })).toEqual({ keys: [z], limit: 5 });
    expect(removeRow('a')({ endpoints: [a, b], limit: 5 })).toEqual({ endpoints: [b], limit: 5 });
    expect(addRow({ id: 'c' })({ keys: [a], limit: 5 })).toEqual({ keys: [a], limit: 5 });
  });

  it('keeps amounts as text where the record has text', () => {
    expect(patchRow('a', { rate: 5 })([{ id: 'a', rate: '4.00' }])).toEqual([{ id: 'a', rate: '5' }]);
  });

  it('returns the same reference when there is nothing to change', () => {
    for (const data of [[b], { data: [b] }, { pages: [{ data: [b] }], pageParams: [1] }, b, 4, null, { counts: 3 }]) {
      expect(rename(data)).toBe(data);
      expect(removeRow('a')(data)).toBe(data);
    }
    expect(addRow(a)([a])).toHaveLength(1);
  });

  it('shows only simple fields the row already has', () => {
    const row = { id: 'a', name: 'A', lines: [{ id: 1 }], tags: ['x'] };
    expect(mergeKnown(row, { name: undefined, lines: [], extra: 1, tags: ['y'] })).toEqual({ ...row, tags: ['y'] });
  });
});

describe('apply, commit and roll back', () => {
  it('puts back exactly what was there in every list and detail', async () => {
    const list = { data: [a, b], meta: { total: 2 } };
    qc.setQueryData(['x', 'list'], list);
    qc.setQueryData(['x', 'detail', 'a'], a);
    const change = await applyOptimistic(qc, patchIn(['x'], 'a', { isActive: false }));
    expect(qc.getQueryData(['x', 'list'])).toMatchObject({ data: [{ id: 'a', isActive: false }, b] });
    expect(qc.getQueryData(['x', 'detail', 'a'])).toMatchObject({ isActive: false });
    rollbackOptimistic(qc, change);
    expect(qc.getQueryData(['x', 'list'])).toEqual(list);
    expect(qc.getQueryData(['x', 'detail', 'a'])).toEqual(a);
  });

  it('keeps another change in flight when one fails, in either order', async () => {
    for (const failFirst of [true, false]) {
      qc.setQueryData(['x'], [a, b]);
      const first = await applyOptimistic(qc, patchIn(['x'], 'a', { name: 'one' }));
      const second = await applyOptimistic(qc, removeIn(['x'], 'b'));
      rollbackOptimistic(qc, failFirst ? first : second);
      expect(qc.getQueryData(['x'])).toEqual(failFirst ? [a] : [{ ...a, name: 'one' }, b]);
      commitOptimistic(qc, failFirst ? second : first);
      expect(qc.getQueryData(['x'])).toEqual(failFirst ? [a] : [{ ...a, name: 'one' }, b]);
    }
  });

  it('goes back to the saved value when a later change of the same field fails', async () => {
    qc.setQueryData(['x'], [a]);
    const first = await applyOptimistic(qc, patchIn(['x'], 'a', { name: 'one' }));
    const second = await applyOptimistic(qc, patchIn(['x'], 'a', { name: 'two' }));
    commitOptimistic(qc, first);
    expect(qc.getQueryData(['x'])).toEqual([{ ...a, name: 'two' }]);
    rollbackOptimistic(qc, second);
    expect(qc.getQueryData(['x'])).toEqual([{ ...a, name: 'one' }]);
  });

  it('does not let a refetch wipe out a pending change, and rolls back to the fresher data', async () => {
    qc.setQueryData(['x'], [a, b]);
    const change = await applyOptimistic(qc, removeIn(['x'], 'a'));
    const c = { id: 'c', name: 'C' };
    await qc.fetchQuery({ queryKey: ['x'], queryFn: async () => [a, b, c] });
    expect(qc.getQueryData(['x'])).toEqual([b, c]);
    rollbackOptimistic(qc, change);
    expect(qc.getQueryData(['x'])).toEqual([a, b, c]);
  });

  it('never counts twice when a refetch already brought the change', async () => {
    qc.setQueryData(['n'], 5);
    const change = await applyOptimistic(qc, [{ key: ['n'], update: countBy((n) => n - 1) }]);
    expect(qc.getQueryData(['n'])).toBe(4);
    await qc.fetchQuery({ queryKey: ['n'], queryFn: async () => 4 });
    commitOptimistic(qc, change);
    expect(qc.getQueryData(['n'])).toBe(4);
  });

  it('swaps a new row for the saved record', async () => {
    qc.setQueryData(['x'], [a]);
    const change = await applyOptimistic(qc, [{ key: ['x'], update: addRow({ id: 'optimistic-1', name: 'New' } as { id: string }) }]);
    expect(qc.getQueryData(['x'])).toEqual([a, { id: 'optimistic-1', name: 'New' }]);
    commitOptimistic(qc, change, { id: 'c', code: 'C-1' });
    expect(qc.getQueryData(['x'])).toEqual([a, { id: 'c', name: 'New', code: 'C-1' }]);
  });

  it('stops a fetch under way from landing with the old data', async () => {
    const answer = deferred<unknown>();
    qc.setQueryData(['x'], [a]);
    void qc.fetchQuery({ queryKey: ['x'], queryFn: () => answer.promise }).catch(() => undefined);
    await applyOptimistic(qc, patchIn(['x'], 'a', { name: 'new' }));
    answer.resolve([a]);
    await Promise.resolve();
    expect(qc.getQueryData(['x'])).toEqual([{ ...a, name: 'new' }]);
  });

  it('writes nothing back after the cache was cleared', async () => {
    qc.setQueryData(['x'], [a]);
    const change = await applyOptimistic(qc, removeIn(['x'], 'a'));
    qc.clear();
    rollbackOptimistic(qc, change);
    expect(qc.getQueryData(['x'])).toBeUndefined();
  });
});

describe('useOptimisticMutation', () => {
  const setup = (save: () => Promise<unknown>, extra: object = {}) => {
    const load = vi.fn(async () => [a, b]);
    const hook = renderHook(
      () => ({
        list: useQuery({ queryKey: ['x'], queryFn: load }),
        remove: useOptimisticMutation({ mutationFn: (_id: string) => save(), optimistic: (id: string) => removeIn(['x'], id), ...extra }),
      }),
      { wrapper },
    );
    return { hook, load };
  };

  it('shows the change before the server answers, then asks for the saved version', async () => {
    const answer = deferred<unknown>();
    const { hook, load } = setup(() => answer.promise);
    await waitFor(() => expect(hook.result.current.list.data).toEqual([a, b]));
    act(() => hook.result.current.remove.mutate('a'));
    await waitFor(() => expect(hook.result.current.list.data).toEqual([b]));
    expect(load).toHaveBeenCalledTimes(1);
    load.mockResolvedValue([b]);
    await act(async () => answer.resolve({}));
    await waitFor(() => expect(load).toHaveBeenCalledTimes(2));
    expect(hook.result.current.list.data).toEqual([b]);
  });

  it('keeps the change without refetching when told not to', async () => {
    const answer = deferred<unknown>();
    const { hook, load } = setup(() => answer.promise, { refetch: false });
    await waitFor(() => expect(hook.result.current.list.data).toEqual([a, b]));
    act(() => hook.result.current.remove.mutate('a'));
    await act(async () => answer.resolve({}));
    await waitFor(() => expect(hook.result.current.remove.isSuccess).toBe(true));
    expect(hook.result.current.list.data).toEqual([b]);
    expect(load).toHaveBeenCalledTimes(1);
  });

  it('takes the change back and says so when the save fails', async () => {
    const answer = deferred<unknown>();
    const onError = vi.fn();
    const { hook } = setup(() => answer.promise, { errorMessage: 'Could not delete', onError });
    await waitFor(() => expect(hook.result.current.list.data).toEqual([a, b]));
    act(() => hook.result.current.remove.mutate('a'));
    await waitFor(() => expect(hook.result.current.list.data).toEqual([b]));
    await act(async () => answer.reject(new Error('In use')));
    await waitFor(() => expect(hook.result.current.list.data).toEqual([a, b]));
    expect(toastError).toHaveBeenCalledTimes(1);
    expect(onError).toHaveBeenCalledTimes(1);
  });
});
