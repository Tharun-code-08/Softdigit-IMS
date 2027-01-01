import { beforeEach, describe, expect, it, vi } from 'vitest';

const h = vi.hoisted(() => ({ get: vi.fn(), request: vi.fn() }));
vi.mock('@/api/client', () => ({ api: { get: h.get, request: h.request } }));
vi.mock('@react-native-community/netinfo', () => ({ default: { addEventListener: vi.fn() } }));

import { fetchEveryRow, fetchHrFile } from './fetch-file';
import { setOnlineForTests } from '@/lib/network';

beforeEach(() => {
  h.get.mockReset();
  h.request.mockReset();
  setOnlineForTests(true);
});

describe('a file of the server', () => {
  const data = new TextEncoder().encode('%PDF-1.7').buffer;

  it('is asked for as bytes, and has the name that the page or the server gives it', async () => {
    h.request.mockResolvedValue({ data, headers: { 'content-disposition': 'attachment; filename="contract.pdf"' } });
    const file = await fetchHrFile({ path: '/employees/e1/documents/d1/open', method: 'POST' });
    expect(h.request).toHaveBeenCalledWith(expect.objectContaining({ url: '/employees/e1/documents/d1/open', method: 'POST', data: {}, responseType: 'arraybuffer' }));
    expect(file).toEqual({ name: 'contract.pdf', mimeType: 'application/pdf', content: new Uint8Array(data) });
    expect((await fetchHrFile({ path: '/employee-import/template', name: 'new-employees.xlsx' })).name).toBe('new-employees.xlsx');
    expect(h.request).toHaveBeenLastCalledWith(expect.objectContaining({ method: 'GET', data: undefined }));
  });

  it('is not asked for without a connection', async () => {
    setOnlineForTests(false);
    await expect(fetchHrFile({ path: '/employee-import/template' })).rejects.toThrow('Cannot reach the server.');
    expect(h.request).not.toHaveBeenCalled();
  });
});

describe('every row', () => {
  const page = (ids: number[], nextCursor: string | null) => ({ data: { success: true, data: ids.map((id) => ({ id })), meta: { nextCursor, hasMore: nextCursor !== null, limit: 100 } } });

  it('is read page by page to the end', async () => {
    h.get.mockResolvedValueOnce(page([1, 2], 'two')).mockResolvedValueOnce(page([3], null));
    expect(await fetchEveryRow('/employees', { status: 'ACTIVE' })).toEqual([{ id: 1 }, { id: 2 }, { id: 3 }]);
    expect(h.get.mock.calls.map(([, { params }]) => params)).toEqual([{ status: 'ACTIVE', take: 100 }, { status: 'ACTIVE', take: 100, cursor: 'two' }]);
  });

  it('stops when the server repeats itself', async () => {
    h.get.mockResolvedValue(page([1], 'same'));
    await fetchEveryRow('/employees', {});
    expect(h.get).toHaveBeenCalledTimes(2);
  });
});
