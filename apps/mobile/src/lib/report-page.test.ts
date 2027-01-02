import { describe, expect, it } from 'vitest';
import { figure, readReport } from './report-page';

type Row = { name: string; at?: number };
const rowOf = (raw: unknown): Row => ({ name: String((raw as { name?: unknown }).name) });
const read = readReport((summary) => figure(summary.total));
const answer = (names: string[], pagination: object) => ({ success: true, data: { summary: { total: '1250.50' }, items: names.map((name) => ({ name })), pagination } });

describe('a report that comes a page at a time', () => {
  it('has its rows, the sums over all pages, and the next page', () => {
    expect(read(answer(['a', 'b'], { page: 1, limit: 2, totalCount: 3 }), rowOf, null)).toEqual({ items: [{ name: 'a', at: 0 }, { name: 'b', at: 1 }], next: 2, total: 3, summary: 1250.5 });
  });

  it('has its rows also under the other name that the server has for them', () => {
    const { data } = answer(['a'], { page: 1, limit: 25, totalCount: 1 });
    const { items: rows, ...rest } = data;
    expect(read({ success: true, data: { ...rest, rows } }, rowOf, null)).toMatchObject({ items: [{ name: 'a', at: 0 }], next: null, total: 1 });
  });

  it('ends with the last page, and with an empty one', () => {
    expect(read(answer(['c'], { page: 2, limit: 2, totalCount: 3 }), rowOf, 2).next).toBeNull();
    expect(read(answer(['a', 'b'], { page: 1, limit: 2, totalCount: 2 }), rowOf, null).next).toBeNull();
    expect(read(answer([], { page: 1, limit: 2, totalCount: 3 }), rowOf, null).next).toBeNull();
  });

  it('keeps two rows that look the same apart, also over the edge of a page', () => {
    const first = read(answer(['a', 'a'], { page: 1, limit: 2, totalCount: 4 }), rowOf, null);
    const second = read(answer(['a', 'a'], { page: 2, limit: 2, totalCount: 4 }), rowOf, 2);
    expect([...first.items, ...second.items].map((row) => row.at)).toEqual([0, 1, 2, 3]);
  });

  it('is empty for an answer that is none', () => {
    for (const nothing of [undefined, null, 'x', [], { data: null }, { data: [] }]) expect(read(nothing, rowOf, null)).toEqual({ items: [], next: null, total: 0, summary: 0 });
  });

  it('reads figures that come as text', () => {
    expect([figure('12.5'), figure(3), figure(null), figure('x'), figure(undefined)]).toEqual([12.5, 3, 0, 0, 0]);
  });
});
