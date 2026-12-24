import { createCipheriv, createDecipheriv, randomBytes } from 'node:crypto';
import sharp from 'sharp';
import { addMonthsClamped } from '../../common/plans/billing-quote';
import { keyringFromEnv, openSecret, sealSecret, type SealedSecret } from '../secret-vault/vault-crypto';
import { badPhoto } from './punch-refusals';

/** The photo of a check-in as a file: read, drawn again, and encrypted. No database here. */
export const MAX_PHOTO_BYTES = 1_048_576;
/** A small file can hold a huge picture, and that needs some 250 MB while it is drawn. Enough for a camera of 24 megapixels. */
const MAX_PIXELS = 25_000_000;
/** The longer side of what is kept. Made smaller while it is read, a large picture needs less memory. */
const MAX_SIDE = 2048;
const JPEG_BEGINS = Buffer.from([0xff, 0xd8, 0xff]);
const CIPHER = 'aes-256-gcm';
const [IV_BYTES, TAG_BYTES] = [12, 16];

/** Photos and map points of check-ins that arrived before this are deleted, and none is taken any more. */
export const keptSince = (now: Date): Date => addMonthsClamped(now, -6);

/** The same picture, upright, as a new JPEG of at most 2048 by 2048: nothing the camera wrote beside it is in there. */
export async function drawAgain(photo: Buffer): Promise<Buffer> {
  // So only the reader for JPEGs ever sees it, and every fault of the photo is one that isFaultOfPhoto knows.
  if (!photo.subarray(0, 3).equals(JPEG_BEGINS)) throw badPhoto();
  try {
    // "error" and not "warning": some phones write JPEGs that every program shows, with a warning.
    const image = sharp(photo, { failOn: 'error', limitInputPixels: MAX_PIXELS });
    return await image.rotate().resize({ width: MAX_SIDE, height: MAX_SIDE, fit: 'inside', withoutEnlargement: true }).jpeg({ quality: 80 }).toBuffer();
  } catch (error) {
    if (error instanceof Error && isFaultOfPhoto(error.message)) throw badPhoto();
    throw error;
  }
}

/**
 * Whether the picture library failed because of the photo. The phone deletes a bad photo, so only what is known counts as
 * one: the refusals of sharp itself, and those of its JPEG reader, which also reports there when the server is short of memory.
 */
export function isFaultOfPhoto(message: string): boolean {
  if (/memory|alloc|thread|temporary file|disk/i.test(message)) return false;
  return /^Input buffer contains unsupported image format|^Input image exceeds pixel limit|VipsJpeg: /.test(message);
}

/** What the seal of the key is bound to, so the key of another photo does not open. */
export const photoKeyName = (photoId: string) => `hr-punch-photo:${photoId}`;

/**
 * Encrypted, so the photo is private in whatever store is set up. Each file has a key of its own, and only that lies under
 * the key of the vault: when that one changes, no file has to be written again.
 */
export function sealPhoto(companyId: string, photoId: string, photo: Buffer): { file: Buffer; key: SealedSecret } {
  const [key, iv] = [randomBytes(32), randomBytes(IV_BYTES)];
  const cipher = createCipheriv(CIPHER, key, iv);
  const body = Buffer.concat([cipher.update(photo), cipher.final()]);
  return { file: Buffer.concat([iv, cipher.getAuthTag(), body]), key: sealSecret(keyringFromEnv(), companyId, photoKeyName(photoId), key.toString('base64')) };
}

export function openPhoto(file: Buffer, { id, companyId, ...sealed }: SealedSecret & { id: string; companyId: string }): Buffer {
  const key = Buffer.from(openSecret(keyringFromEnv(), companyId, photoKeyName(id), sealed), 'base64');
  const decipher = createDecipheriv(CIPHER, key, file.subarray(0, IV_BYTES), { authTagLength: TAG_BYTES });
  decipher.setAuthTag(file.subarray(IV_BYTES, IV_BYTES + TAG_BYTES));
  return Buffer.concat([decipher.update(file.subarray(IV_BYTES + TAG_BYTES)), decipher.final()]);
}
