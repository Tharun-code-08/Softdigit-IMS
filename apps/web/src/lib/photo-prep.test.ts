import { describe, expect, it } from 'vitest';
import { MAX_PHOTOS, fitWithin, isHeic, isPhotoFile, isPhotoName, jpegName, namedForUpload, preparePhoto, sortPicked, PhotoPrepError } from './photo-prep';

const file = (name: string, type = '', size = 10) => new File([new Uint8Array(size)], name, { type });
const isSheet = (name: string) => /\.(csv|xlsx|xls)$/i.test(name);

describe('photo-prep', () => {
  it('recognises photos, PDFs and iPhone HEIC by name or type', () => {
    expect(['a.jpg', 'a.JPEG', 'a.png', 'a.webp', 'a.heic', 'a.HEIF', 'a.pdf'].every(isPhotoName)).toBe(true);
    expect(isPhotoName('a.docx')).toBe(false);
    expect(isHeic(file('IMG_1.HEIC'))).toBe(true);
    expect(isHeic(file('IMG_1', 'image/heif'))).toBe(true);
    expect(isHeic(file('a.jpg', 'image/jpeg'))).toBe(false);
  });

  it('shrinks a long side to the limit and keeps the shape', () => {
    expect(fitWithin(4000, 3000)).toEqual({ width: 3000, height: 2250 });
    expect(fitWithin(3000, 6000)).toEqual({ width: 1500, height: 3000 });
    expect(fitWithin(800, 600)).toEqual({ width: 800, height: 600 });
    expect(jpegName('IMG_0001.HEIC')).toBe('IMG_0001.jpg');
  });

  it('sends a PDF and an ordinary photo as they are', async () => {
    const pdf = file('bill.pdf', 'application/pdf');
    const jpg = file('note.jpg', 'image/jpeg', 2000);
    expect(await preparePhoto(pdf)).toBe(pdf);
    expect(await preparePhoto(jpg)).toBe(jpg);
  });

  it('says plainly when the browser cannot open a HEIC photo, and when a photo is too large', async () => {
    // jsdom has no createImageBitmap: the same path a browser without HEIC support takes.
    await expect(preparePhoto(file('IMG_1.heic'))).rejects.toThrow(/cannot open HEIC photos/);
    await expect(preparePhoto(file('IMG_1.heic'))).rejects.toBeInstanceOf(PhotoPrepError);
    const huge = file('big.jpg', 'image/jpeg', 13 * 1024 * 1024);
    await expect(preparePhoto(huge)).rejects.toThrow(/too large/);
  });

  describe('phone picks without a file extension', () => {
    it('accepts them by the type the phone declared', () => {
      expect(isPhotoFile({ name: 'blob', type: 'image/jpeg' })).toBe(true);
      expect(isPhotoFile({ name: 'image', type: 'image/jpg' })).toBe(true);
      expect(isPhotoFile({ name: 'IMG_2026', type: 'image/png' })).toBe(true);
      expect(isPhotoFile({ name: 'photo', type: 'application/pdf' })).toBe(true);
      expect(sortPicked([new File([new Uint8Array(10)], 'blob', { type: 'image/jpeg' })], { readsDocuments: true, isSpreadsheet: isSheet })).toMatchObject({ kind: 'photos' });
    });

    it('names them by their type before sending', () => {
      const jpeg = namedForUpload(new File([new Uint8Array(10)], 'blob', { type: 'image/jpeg' }));
      expect(jpeg.name).toBe('blob.jpg');
      const paper = namedForUpload(new File([new Uint8Array(10)], 'photo', { type: 'application/pdf' }));
      expect(paper.name).toBe('photo.pdf');
      expect(namedForUpload(new File([new Uint8Array(10)], 'shot.png', { type: 'image/png' })).name).toBe('shot.png');
    });
  });

  describe('sortPicked', () => {
    const read = { readsDocuments: true, isSpreadsheet: isSheet };
    it('takes one spreadsheet, or photos together', () => {
      expect(sortPicked([file('v.csv')], read)).toMatchObject({ kind: 'spreadsheet' });
      expect(sortPicked([file('1.jpg'), file('2.png')], read)).toMatchObject({ kind: 'photos' });
    });
    it('refuses what it cannot take, with the reason', () => {
      expect(sortPicked([file('v.csv'), file('1.jpg')], read)).toMatchObject({ kind: 'refused', message: expect.stringMatching(/not both/) });
      expect(sortPicked([file('a.csv'), file('b.csv')], read)).toMatchObject({ kind: 'refused', message: 'Attach one spreadsheet at a time.' });
      expect(sortPicked(Array.from({ length: MAX_PHOTOS + 1 }, (_, i) => file(`${i}.jpg`)), read)).toMatchObject({ kind: 'refused', message: expect.stringContaining(`${MAX_PHOTOS} photos`) });
      expect(sortPicked([file('n.docx')], read)).toMatchObject({ kind: 'refused', message: expect.stringMatching(/photo \(JPG/) });
      expect(sortPicked([file('1.jpg')], { ...read, readsDocuments: false })).toEqual({ kind: 'refused', message: 'Attach an Excel or CSV file.' });
      expect(sortPicked([], read)).toEqual({ kind: 'refused', message: '' });
    });
  });
});
