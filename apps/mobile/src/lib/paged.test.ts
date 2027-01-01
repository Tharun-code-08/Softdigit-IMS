import { describe, expect, it } from 'vitest';
import { listQuery, listView, mergeRows, nextPageAt, pageQuery, readPage } from './paged';

const row = (raw: unknown) => raw as { id: string };
const ids = (...list: string[]) => list.map((id) => ({ id }));

describe('readPage', () => {
  it('reads paging that sits beside the rows', () => {
    const body = { success: true, data: ids('a'), meta: { nextCursor: null, limit: 25, total: 60, page: 1, totalPages: 3, hasMore: true } };
    expect(readPage(body, row, null)).toEqual({ items: ids('a'), next: 2, total: 60 });
    expect(readPage({ ...body, meta: { ...body.meta, page: 3, hasMore: false } }, row, 3).next).toBeNull();
  });

  it('follows a cursor', () => {
    expect(readPage({ success: true, data: ids('a'), meta: { nextCursor: 'c1', hasNextPage: true } }, row, null).next).toBe('c1');
    expect(readPage({ success: true, data: ids('a'), meta: { nextCursor: 'c1', hasMore: false } }, row, null).next).toBeNull();
  });

  it('reads rows nested one level down, and lists without paging', () => {
    expect(readPage({ success: true, data: { data: ids('a'), total: 1, page: 1, hasMore: false } }, row, null)).toEqual({ items: ids('a'), next: null, total: 1 });
    expect(readPage({ success: true, data: { items: ids('a', 'b'), total: 5, page: 1, limit: 2 } }, row, null).next).toBe(2);
    expect(readPage({ success: true, data: ids('a'), meta: { requestId: 'r', ts: 't' } }, row, null)).toEqual({ items: ids('a'), next: null, total: null });
    expect(readPage(ids('a'), row, null).items).toEqual(ids('a'));
    expect(readPage(undefined, row, null).items).toEqual([]);
  });

  it('stops at the end, at an empty page and on a repeat', () => {
    expect(nextPageAt({ items: ids('a'), next: 2, total: null }, [null])).toBe(2);
    expect(nextPageAt({ items: ids('a'), next: 2, total: null }, [null, 2])).toBeUndefined();
    expect(nextPageAt({ items: [], next: 'c', total: null }, [null])).toBeUndefined();
    expect(nextPageAt({ items: ids('a'), next: null, total: null }, [null])).toBeUndefined();
    expect(pageQuery(null)).toEqual({});
    expect(pageQuery(2)).toEqual({ page: 2 });
    expect(pageQuery('c1')).toEqual({ cursor: 'c1' });
  });

  it('shows each row once and keeps rows over an error', () => {
    const pages = [{ items: ids('a', 'b'), next: 2, total: 3 }, { items: ids('b', 'c'), next: null, total: 3 }];
    expect(mergeRows(pages, (r) => r.id)).toEqual(ids('a', 'b', 'c'));
    expect(listView({ hasData: true, rows: 3, isError: true })).toBe('rows');
    expect(listView({ hasData: false, rows: 0, isError: true })).toBe('error');
    expect(listView({ hasData: false, rows: 0, isError: false })).toBe('loading');
    expect(listView({ hasData: true, rows: 0, isError: false })).toBe('empty');
  });
});

describe('what is asked for', () => {
  const asked = { params: { status: 'DRAFT', shop_id: '' }, pagedParams: { search: 'asha', from: undefined }, sizeParam: 'take', pageSize: 25 } as const;

  it('is a page with the filters that are on', () => {
    expect(listQuery(asked, null)).toEqual({ status: 'DRAFT', search: 'asha', take: 25 });
    expect(listQuery(asked, 'c1')).toEqual({ status: 'DRAFT', search: 'asha', take: 25, cursor: 'c1' });
    expect(listQuery({ ...asked, sizeParam: 'limit' }, 2)).toEqual({ status: 'DRAFT', search: 'asha', limit: 25, page: 2 });
    expect(listQuery({ ...asked, sizeParam: null }, 'c1')).toEqual({ status: 'DRAFT', search: 'asha', cursor: 'c1' });
  });

  it('is the whole list, and nothing an older server would refuse, where it has no pages', () => {
    expect(listQuery({ ...asked, paged: false }, null)).toEqual({ status: 'DRAFT' });
    expect(listQuery({ ...asked, paged: false }, 'c1')).toEqual({ status: 'DRAFT' });
  });
});
