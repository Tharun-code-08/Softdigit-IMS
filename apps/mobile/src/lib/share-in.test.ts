/** What the app makes of a share, with the library and the phone's disk made up. */
import { beforeEach, describe, expect, it, vi } from 'vitest';

type Shared = { value: string; mimeType: string; contentUri: string | null; contentMimeType: string | null };
const h = vi.hoisted(() => ({ shared: [] as unknown[], sizes: new Map<string, number>(), resolve: vi.fn<() => Promise<unknown[]>>(), clear: vi.fn(), raw: vi.fn<() => unknown[]>(), tags: vi.fn() }));
vi.mock('expo-sharing', () => ({ getSharedPayloads: h.raw, getResolvedSharedPayloadsAsync: h.resolve, clearSharedPayloads: h.clear }));
vi.mock('expo-file-system', () => ({
  File: class {
    constructor(public uri: string) {}
    get exists() {
      return h.sizes.has(this.uri);
    }
    get size() {
      return h.sizes.get(this.uri) ?? 0;
    }
  },
}));
vi.mock('@/lib/photo-tags', () => ({ clearPhotoTags: h.tags }));

import { PHOTO_WORDS, SHARE_WORDS } from './assistant-words';
import { useArrivalStore } from '@/store/arrivalStore';
import { dropShare, readShare, sharedNow } from './share-in';

const LIMITS = { pages: 4, bytesEach: 1000 };
/** The library names a file also for one that it could not copy (`size` 0). */
function share(...files: { mime?: string; size?: number }[]): void {
  h.sizes.clear();
  h.shared = files.map(({ mime = 'image/jpeg', size = 500 }, index): Shared => {
    if (size > 0) h.sizes.set(`file:///cache/${index}.jpg`, size);
    return { value: `content://whatsapp/${index}`, mimeType: mime, contentUri: `file:/cache/${index}.jpg`, contentMimeType: mime };
  });
}
const uris = async () => (await readShare(LIMITS)).photos.map(({ uri }) => uri);

beforeEach(() => {
  vi.clearAllMocks();
  h.raw.mockImplementation(() => h.shared);
  h.resolve.mockImplementation(async () => h.shared);
  h.tags.mockImplementation(async (_uri: string, name: string) => ({ name, type: 'image/jpeg' }));
  share();
});

describe('what is shared now', () => {
  it('is known without a copy of it', () => {
    share({}, {});
    expect(sharedNow()).toMatch(/\ncontent:\/\/whatsapp\/0\ncontent:\/\/whatsapp\/1$/);
    expect(h.resolve).not.toHaveBeenCalled();
  });

  it('is another one once something new has come, also from the same address', () => {
    share({});
    const first = sharedNow();
    expect(sharedNow()).toBe(first);
    useArrivalStore.getState().arrived();
    expect(sharedNow()).not.toBe(first);
  });

  it('is nothing on a phone that cannot receive', () => {
    h.raw.mockImplementation(() => {
      throw new Error('Not here');
    });
    h.clear.mockImplementationOnce(() => {
      throw new Error('Not here');
    });
    expect(sharedNow()).toBeNull();
    expect(dropShare).not.toThrow();
  });
});

describe('reading it', () => {
  it('takes each picture without the tags of the camera', async () => {
    share({}, {});
    expect(await readShare(LIMITS)).toEqual({
      photos: [0, 1].map((n) => ({ uri: `file:///cache/${n}.jpg`, name: 'photo.jpg', type: 'image/jpeg', size: 500 })),
      problem: null,
    });
    expect(h.tags).toHaveBeenCalledTimes(2);
  });

  it('takes the first four, and says so', async () => {
    share({}, {}, {}, {}, {});
    expect(await uris()).toHaveLength(4);
    expect((await readShare(LIMITS)).problem).toBe(PHOTO_WORDS.onlyFirst(4));
  });

  it('copies no whole album', async () => {
    share(...Array.from({ length: 11 }, () => ({})));
    expect(await readShare(LIMITS)).toEqual({ photos: [], problem: SHARE_WORDS.tooMany(4) });
    expect(h.resolve).not.toHaveBeenCalled();
  });

  it('opens no web address, no other kind of file and nothing of the app itself', async () => {
    h.shared = [{ value: 'https://example.com/a.jpg', mimeType: 'text/plain' }];
    expect(await readShare(LIMITS)).toEqual({ photos: [], problem: SHARE_WORDS.noPicture });
    h.shared = [{ value: 'file:///data/data/com.softdigit.retailims/files/a.jpg', mimeType: 'image/jpeg' }];
    expect(await readShare(LIMITS)).toEqual({ photos: [], problem: SHARE_WORDS.notOpened });
    expect(h.resolve).not.toHaveBeenCalled();
  });

  it('leaves out what is not there, too large or no picture, and keeps the others', async () => {
    share({ size: 0 }, {}, { size: 1001 }, { mime: 'application/pdf' });
    expect(await uris()).toEqual(['file:///cache/1.jpg']);
    expect((await readShare(LIMITS)).problem).toBe(SHARE_WORDS.noPicture);
  });

  it('takes none whose tags cannot be taken out, as its bytes are of another kind', async () => {
    share({});
    h.tags.mockResolvedValue(null);
    expect(await readShare(LIMITS)).toEqual({ photos: [], problem: SHARE_WORDS.otherKind });
  });

  it('says that it could not be opened, and does not throw', async () => {
    share({});
    h.resolve.mockRejectedValueOnce(new Error('The other app is gone'));
    expect(await readShare(LIMITS)).toEqual({ photos: [], problem: SHARE_WORDS.notOpened });
    share();
    expect(await readShare(LIMITS)).toEqual({ photos: [], problem: SHARE_WORDS.notOpened });
  });
});
