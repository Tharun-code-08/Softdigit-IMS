import sharp from 'sharp';

/** A small file can hold a huge picture, and that needs some 250 MB while it is drawn. Enough for a camera of 24 megapixels. */
const MAX_PIXELS = 25_000_000;

/**
 * The same picture, upright, of at most `side` by `side`: nothing the camera wrote beside it is in there. Made smaller while
 * it is read, a large picture needs less memory. In the turn of inDrawingTurn.
 */
export function redraw(file: Buffer, type: 'JPEG' | 'PNG', side: number): Promise<Buffer> {
  // "error" and not "warning": some phones write JPEGs that every program shows, with a warning.
  const image = sharp(file, { failOn: 'error', limitInputPixels: MAX_PIXELS }).rotate().resize({ width: side, height: side, fit: 'inside', withoutEnlargement: true });
  return (type === 'PNG' ? image.png() : image.jpeg({ quality: 80 })).toBuffer();
}

/** Whether the picture library failed for want of memory or disk space. The picture can be fine then. */
export const isFaultOfServer = (message: string): boolean => /memory|alloc|thread|temporary file|disk/i.test(message);

export const isTooManyPixels = (message: string): boolean => message.startsWith('Input image exceeds pixel limit');
