import { beforeEach, describe, expect, it, vi } from 'vitest';

type Headers = Record<string, string>;
const h = vi.hoisted(() => ({ isRefused: true, asked: [] as Headers[], get: vi.fn<(url: string, config: { headers: Headers }) => Promise<unknown>>() }));
vi.mock('expo-file-system', () => {
  class File {
    uri: string;
    exists = false;
    constructor(folder: string, name: string) {
      this.uri = `${folder}/${name}`;
    }
    static downloadFileAsync = async (_url: string, to: File, { headers }: { headers: Headers }) => {
      h.asked.push(headers);
      if (h.isRefused) throw new Error('The server answered with 404');
      return to;
    };
  }
  return { File, Paths: { cache: 'cache' } };
});
vi.mock('expo-sharing', () => ({}));
vi.mock('@/api/client', () => ({ api: { defaults: { baseURL: 'https://server.test' }, get: h.get }, refreshSessionOnce: async () => null }));
vi.mock('@/lib/auth/client-identity', () => ({ clientIdentityHeaders: async () => ({}) }));
vi.mock('@/store/lockStore', () => ({ currentAppLockHeader: () => 'off' }));

import { downloadPdfFile } from './pdf-download';

const shops = () => [h.asked[0]?.['X-Shop-Id'], h.get.mock.calls[0]?.[1].headers['X-Shop-Id']];

beforeEach(() => {
  h.isRefused = true;
  h.asked.length = 0;
  h.get.mockReset();
  h.get.mockRejectedValue({ response: { status: 403, data: { error: { message: 'Only an owner may print this.' } } } });
});

describe('a PDF that the server refuses', () => {
  it('is asked about once more in the same shop, for why', async () => {
    await expect(downloadPdfFile('/eway-bills/e1/pdf', 'eway.pdf', 'town')).rejects.toMatchObject({ message: 'Only an owner may print this.', status: 403 });
    expect(shops()).toEqual(['town', 'town']);
  });

  it('is so as well where it hangs on no shop: never in the shop that the person works in by now', async () => {
    await expect(downloadPdfFile('/documents/invoice/i1/pdf', 'INV-1.pdf')).rejects.toMatchObject({ status: 403 });
    expect(shops()).toEqual(['none', 'none']);
  });
});

it('answers where the file is, and asks nothing more', async () => {
  h.isRefused = false;
  expect(await downloadPdfFile('/documents/invoice/i1/pdf', 'INV-1.pdf')).toBe('cache/INV-1.pdf');
  expect(h.get).not.toHaveBeenCalled();
});
