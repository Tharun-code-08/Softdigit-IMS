import { describe, expect, it } from 'vitest';
import { PHOTO_WORDS, SHARE_WORDS } from './assistant-words';
import { fileAddress, refusedShare, sharedPhoto, shareId, shareStep, type SharedFile, type ShareNow } from './shared-files';

const MINUTE = 60_000;
const MB = 1024 * 1024;
const now = (over: Partial<ShareNow> = {}): ShareNow => ({ isSignedIn: true, isUnconfirmed: false, needsSetup: false, isForHr: false, isIn: true, isLocked: false, heldMs: 0, ...over });

describe('to whom something shared is shown', () => {
  it('opens for somebody who is in', () => {
    expect(shareStep(now())).toBe('open');
    // With no signal the phone only knows them from before.
    expect(shareStep(now({ isUnconfirmed: true }))).toBe('open');
  });

  it('waits for the app lock, and for the first page: an invitation or the choice of a company comes before', () => {
    expect(shareStep(now({ isLocked: true }))).toBe('wait');
    expect(shareStep(now({ isIn: false }))).toBe('wait');
  });

  it('waits for a sign-in, but not for whoever comes later', () => {
    const out = now({ isSignedIn: false, isIn: false, isLocked: true });
    expect(shareStep({ ...out, heldMs: 9 * MINUTE })).toBe('hold');
    expect(shareStep({ ...out, heldMs: 11 * MINUTE })).toBe('late');
    expect(shareStep(now({ heldMs: 9 * MINUTE }))).toBe('open');
    expect(shareStep(now({ heldMs: 11 * MINUTE }))).toBe('late');
  });

  it('is not for a login of HR, nor before the set-up is done', () => {
    expect(shareStep(now({ isForHr: true }))).toBe('hr');
    expect(shareStep(now({ needsSetup: true, isIn: false }))).toBe('setup');
  });

  it('goes by what the server says of them, not by what the phone remembers', () => {
    expect(shareStep(now({ isForHr: true, isUnconfirmed: true }))).toBe('wait');
    expect(shareStep(now({ needsSetup: true, isUnconfirmed: true }))).toBe('wait');
  });
});

describe('which share it is', () => {
  it('goes by the addresses of the files, and by when it came', () => {
    expect(shareId([], 1)).toBeNull();
    expect(shareId([{ value: 'content://a/1' }, { value: 'content://a/2' }], 1)).toBe(shareId([{ value: 'content://a/1' }, { value: 'content://a/2' }], 1));
    expect(shareId([{ value: 'content://a/1' }], 1)).not.toBe(shareId([{ value: 'content://a/2' }], 1));
    expect(shareId([{ value: 'content://a/1' }], 1)).not.toBe(shareId([{ value: 'content://a/1' }], 2));
  });
});

describe('what is opened at all', () => {
  const given = (value: string, mimeType?: string) => ({ value, mimeType });
  const PICTURE = given('content://com.whatsapp.provider.media/item/1', 'image/jpeg');

  it.each(['content://media/external/images/1', 'content://0@media/external/images/1', 'content://com.softdigit.retailims2.files/1'])('%s is', (value) => {
    expect(refusedShare([given(value, 'image/png')])).toBeNull();
    expect(refusedShare([given(value)])).toBeNull();
  });

  it('is at least one picture', () => {
    expect(refusedShare([given('content://a/1', 'application/pdf')])).toBe(SHARE_WORDS.noPicture);
    expect(refusedShare([given('content://a/1', 'application/pdf'), PICTURE])).toBeNull();
  });

  it.each([
    'file:///data/data/com.softdigit.retailims/files/a.jpg',
    'content://com.softdigit.retailims.SharingFileProvider/a.jpg',
    'content://10@com.softdigit.retailims.SharingFileProvider/a.jpg',
    'content://%63om.softdigit.retailims.SharingFileProvider/a.jpg',
    'https://example.com/a.jpg',
  ])('%s is not, also beside a picture', (value) => {
    expect(refusedShare([PICTURE, given(value, 'image/jpeg')])).toBe(SHARE_WORDS.notOpened);
  });
});

describe('a shared picture', () => {
  const file = (over: Partial<SharedFile> = {}): SharedFile => ({ uri: 'file:/data/cache/expo-sharing/1/IMG%201.jpg', mime: 'image/jpeg', size: 2 * MB, ...over });
  const read = (over: Partial<SharedFile> = {}) => sharedPhoto(file(over), 12 * MB);

  it('is a page, under the address that the rest of the app writes', () => {
    expect(read()).toEqual({ photo: { uri: 'file:///data/cache/expo-sharing/1/IMG%201.jpg', name: 'photo.jpg', type: 'image/jpeg', size: 2 * MB } });
    expect(fileAddress('file:///data/a.jpg')).toBe('file:///data/a.jpg');
  });

  it.each([['image/png', 'photo.png'], ['image/x-png', 'photo.png'], ['IMAGE/JPG; q=1', 'photo.jpg'], ['image/*', 'photo.jpg'], [null, 'photo.jpg']])('%s is taken', (mime, name) => {
    expect(read({ mime })).toMatchObject({ photo: { name } });
  });

  it.each(['image/webp', 'image/heic', 'image/gif', 'image/svg+xml', 'image/toString'])('%s is none that can be read', (mime) => expect(read({ mime })).toEqual({ problem: SHARE_WORDS.otherKind }));
  it.each(['application/pdf', 'text/plain', 'video/mp4', 'constructor'])('%s is no picture', (mime) => expect(read({ mime })).toEqual({ problem: SHARE_WORDS.noPicture }));

  it('is looked for: an address can have nothing behind it', () => expect(read({ size: 0 })).toEqual({ problem: SHARE_WORDS.notOpened }));
  it('may be as large as the server takes', () => {
    expect(read({ size: 12 * MB })).toHaveProperty('photo');
    expect(read({ size: 12 * MB + 1 })).toEqual({ problem: expect.stringContaining('12 MB') });
  });
});

describe('the words', () => {
  it('count', () => {
    expect([SHARE_WORDS.pages(1), SHARE_WORDS.pages(3), PHOTO_WORDS.onlyFirst(4)]).toEqual(['1 page', '3 pages', 'Only the first 4 pages were taken.']);
    expect(SHARE_WORDS.tooMany(4)).toBe('That is too many at once. Share up to 4 pictures.');
  });
});
