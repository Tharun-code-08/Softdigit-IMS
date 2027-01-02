import { describe, expect, it } from 'vitest';
import { MAX_PHOTO_BYTES, pageName, photoLimits, questionWords, readingPages, sentText, stageWords, usablePhoto, whatsAppText, type LocalPhoto } from './chat-photos';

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

  it('takes as many pages, and as large ones, as the server says, and as an older one always did', () => {
    expect(photoLimits({ pages: 6, bytesEach: 5_000_000 })).toEqual({ pages: 6, bytesEach: 5_000_000 });
    expect([undefined, null, {}, { pages: 0, bytesEach: '9' }].map(photoLimits)).toEqual(Array.from({ length: 4 }, () => ({ pages: 4, bytesEach: MAX_PHOTO_BYTES })));
    expect(usablePhoto({ uri: 'u', fileSize: 6_000_000 }, 5_500_000)).toEqual({ problem: 'That picture is larger than 5 MB. Take it again at a smaller size.' });
  });

  it('numbers the pages of a paper', () => {
    expect([pageName(photo, 0, 1), pageName(photo, 1, 3)]).toEqual(['photo.jpg', 'page-2.jpg']);
  });

  it('says how much has gone, and never more than there is', () => {
    expect([sentText({ sent: 1_258_291, total: 1_992_294 }), sentText({ sent: 9_000_000, total: 1_992_294 }), sentText({ sent: 0, total: 20_000 })]).toEqual(['1.2 of 1.9 MB', '1.9 of 1.9 MB', '0.0 of 0.1 MB']);
  });

  it('says how far the reading is', () => {
    expect(stageWords(null)).toBe('Reading the photo…');
    expect(stageWords({ step: 'matching', lines: 14 })).toBe('Matching 14 items to your products…');
    expect(stageWords({ step: 'matching', lines: 1 })).toBe('Matching 1 item to your products…');
    expect(stageWords({ step: 'checking' })).toBe('Checking the figures…');
    expect([stageWords({ step: 'answering' }), stageWords({ step: 'answering', label: 'Searching products…' })]).toEqual(['Writing the answer…', 'Searching products…']);
  });

  it('says what is done for a typed question, once the server says it', () => {
    expect([null, { step: 'working' }, { step: 'working', label: 'Checking purchase orders…' }].map(questionWords)).toEqual(['Working…', 'Working…', 'Checking purchase orders…']);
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
