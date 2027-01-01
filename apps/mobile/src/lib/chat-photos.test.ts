import { describe, expect, it } from 'vitest';
import { MAX_PHOTO_BYTES, pageName, photoTurnText, readingPages, stageWords, usablePhoto, whatsAppText, type LocalPhoto } from './chat-photos';

const photo: LocalPhoto = { uri: 'file:///a.jpg', name: 'photo.jpg', type: 'image/jpeg' };

describe('photos sent from the chat', () => {
  it('names a picture after what its bytes are', () => {
    expect(usablePhoto({ uri: 'u', mimeType: 'image/png' })).toEqual({ photo: { uri: 'u', name: 'photo.png', type: 'image/png' } });
    expect(usablePhoto({ uri: 'u' })).toEqual({ photo: { uri: 'u', name: 'photo.jpg', type: 'image/jpeg' } });
    expect(usablePhoto({ uri: 'u', mimeType: 'image/jpg', fileSize: 10 })).toEqual({ photo: { uri: 'u', name: 'photo.jpg', type: 'image/jpeg', size: 10 } });
  });

  it('refuses a format the server cannot read and a picture too large', () => {
    expect(usablePhoto({ uri: 'u', mimeType: 'image/heic' })).toHaveProperty('problem');
    expect(usablePhoto({ uri: 'u', mimeType: 'image/jpeg', fileSize: MAX_PHOTO_BYTES + 1 })).toEqual({ problem: 'That picture is larger than 12 MB. Take it again at a smaller size.' });
  });

  it('knows what the saved question will say', () => {
    expect(photoTurnText('  my bill ', [photo])).toBe('my bill');
    expect(photoTurnText('', [photo])).toBe('Attached photo.jpg');
    expect(photoTurnText('', [photo, photo])).toBe('Attached 2 photos');
    expect(pageName(photo, 1, 3)).toBe('page-2.jpg');
  });

  it('says how far the reading is', () => {
    expect(stageWords(null)).toBe('Reading the photo…');
    expect(stageWords({ step: 'matching', lines: 14 })).toBe('Matching 14 lines to your products…');
    expect(stageWords({ step: 'matching', lines: 1 })).toBe('Matching 1 line to your products…');
    expect(stageWords({ step: 'checking' })).toBe('Checking the figures…');
  });
});

describe('pages that were read', () => {
  const photos = [
    { reading: 7, count: 2 },
    { reading: 7, count: 2 },
    { reading: 9, count: 1 },
  ];

  it('lists each page once, and one reading when asked', () => {
    expect(readingPages(photos)).toEqual([
      { reading: 7, index: 0 },
      { reading: 7, index: 1 },
      { reading: 9, index: 0 },
    ]);
    expect(readingPages(photos, 9)).toEqual([{ reading: 9, index: 0 }]);
    expect(readingPages(photos, 4)).toEqual([]);
  });

  it('takes the tag off a WhatsApp picture or file', () => {
    expect(whatsAppText('[photo] for the shop')).toBe('for the shop');
    expect(whatsAppText('[photo]')).toBe('');
    expect(whatsAppText('[file: list.pdf]')).toBe('list.pdf');
    expect(whatsAppText('[file: list.pdf] add these')).toBe('add these');
    expect(whatsAppText('How are sales?')).toBe('How are sales?');
  });
});
