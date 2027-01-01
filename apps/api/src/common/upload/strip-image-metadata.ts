import { BadRequestException } from '@nestjs/common';

// Typed and loaded as in product-image-storage.service.ts.
type SharpModule = typeof import('sharp');
type SharpFn = SharpModule extends { default: infer D } ? D : SharpModule;
const sharp = require('sharp') as SharpFn;

/**
 * The uploaded picture as it is kept: upright, in the format it came in, and without the
 * metadata a camera writes beside it (EXIF, the GPS position among it).
 */
export async function stripImageMetadata(image: Buffer, format: 'png' | 'jpeg' | 'webp', refusal: string): Promise<Buffer> {
  try {
    return await sharp(image, { failOn: 'error' })
      .rotate()
      // No quality for PNG: sharp would reduce it to a palette.
      .toFormat(format, format === 'png' ? {} : { quality: 90 })
      .toBuffer();
  } catch {
    throw new BadRequestException(refusal);
  }
}
