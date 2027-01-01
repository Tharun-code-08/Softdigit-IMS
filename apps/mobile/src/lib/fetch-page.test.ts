import { beforeEach, describe, expect, it, vi } from 'vitest';

const h = vi.hoisted(() => ({ get: vi.fn() }));
vi.mock('@/api/client', () => ({ api: { get: h.get } }));

import { fetchPage, num } from './fetch-page';

const name = (row: Record<string, unknown>) => String(row.name);

describe('fetchPage', () => {
  beforeEach(() => h.get.mockReset());

  it('asks for a page, leaves empty filters out, and hands on where the next one starts', async () => {
    h.get.mockResolvedValue({ data: { data: [{ name: 'Asha' }, { name: 'Ravi' }], meta: { hasMore: true, nextCursor: 'c2' } } });
    const page = await fetchPage('/customers', { search: '', status: undefined, shop_id: 's1' }, undefined, name);
    expect(h.get).toHaveBeenCalledWith('/customers', { params: { take: 25, shop_id: 's1' } });
    expect(page).toEqual({ items: ['Asha', 'Ravi'], nextCursor: 'c2' });
  });

  it('goes on from a cursor and stops at the last page', async () => {
    h.get.mockResolvedValue({ data: { data: [{ name: 'Meena' }], meta: { hasMore: false, nextCursor: 'c3' } } });
    const page = await fetchPage('/customers', {}, 'c2', name);
    expect(h.get).toHaveBeenCalledWith('/customers', { params: { take: 25, cursor: 'c2' } });
    expect(page).toEqual({ items: ['Meena'], nextCursor: undefined });
  });
});

describe('num', () => {
  it('reads text and numbers, and takes anything else as 0', () => {
    expect([num('12.50'), num(3), num(null), num(undefined), num('abc')]).toEqual([12.5, 3, 0, 0, 0]);
  });
});
