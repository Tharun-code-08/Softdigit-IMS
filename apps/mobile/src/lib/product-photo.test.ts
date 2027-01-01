import { describe, expect, it } from 'vitest';
import { usablePhoto } from './chat-photos';
import { MAX_PRODUCT_PHOTO_BYTES, photoProblem } from './product-photo';

describe('the photo of a product', () => {
  it('is refused before it is sent when the server would not take it', () => {
    expect(usablePhoto({ uri: 'u', fileSize: MAX_PRODUCT_PHOTO_BYTES }, MAX_PRODUCT_PHOTO_BYTES)).toHaveProperty('photo');
    expect(usablePhoto({ uri: 'u', fileSize: MAX_PRODUCT_PHOTO_BYTES + 1 }, MAX_PRODUCT_PHOTO_BYTES)).toEqual({ problem: 'That picture is larger than 8 MB. Take it again at a smaller size.' });
    expect(usablePhoto({ uri: 'u', mimeType: 'image/heic' }, MAX_PRODUCT_PHOTO_BYTES)).toHaveProperty('problem');
  });

  it('says why it did not arrive', () => {
    const refused = (status: number, message: string) => ({ isAxiosError: true, response: { status, data: { error: { message } } } });
    expect(photoProblem(refused(400, 'Image must be a PNG, JPEG, or WebP file'))).toBe('Image must be a PNG, JPEG, or WebP file');
    expect(photoProblem(refused(413, 'File too large'))).toBe('Image upload failed. The photo is larger than 8 MB.');
    expect(photoProblem({ isAxiosError: true, message: 'Network Error' })).toMatch(/couldn’t tell/);
  });
});
