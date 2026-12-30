import { addMonthsClamped } from '../../common/plans/billing-quote';
import { isFaultOfServer, redraw } from '../../common/private-files/pictures';
import { openFile, sealFile } from '../../common/private-files/private-file';
import type { SealedSecret } from '../secret-vault/vault-crypto';
import { badPhoto } from './punch-refusals';

/** The photo of a check-in as a file: read, drawn again, and encrypted. No database here. */
/** Some phones send the full picture of their camera, 3 to 6 MB, whatever size the app asks them for. What is kept is drawn smaller. */
export const MAX_PHOTO_BYTES = 8 * 1_048_576;
/** The longer side of what is kept. */
const MAX_SIDE = 2048;
const JPEG_BEGINS = Buffer.from([0xff, 0xd8, 0xff]);

/** Photos and map points of check-ins that arrived before this are deleted, and none is taken any more. */
export const keptSince = (now: Date): Date => addMonthsClamped(now, -6);

/** The same picture, upright, as a new JPEG of at most 2048 by 2048: nothing the camera wrote beside it is in there. */
export async function drawAgain(photo: Buffer): Promise<Buffer> {
  // So only the reader for JPEGs ever sees it, and every fault of the photo is one that isFaultOfPhoto knows.
  if (!photo.subarray(0, 3).equals(JPEG_BEGINS)) throw badPhoto();
  try {
    return await redraw(photo, 'JPEG', MAX_SIDE);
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
  if (isFaultOfServer(message)) return false;
  return /^Input buffer contains unsupported image format|^Input image exceeds pixel limit|VipsJpeg: /.test(message);
}

/** What the seal of the key is bound to, so the key of another photo does not open. */
export const photoKeyName = (photoId: string) => `hr-punch-photo:${photoId}`;

export const sealPhoto = (companyId: string, photoId: string, photo: Buffer) => sealFile({ companyId, name: photoKeyName(photoId) }, photo);

export const openPhoto = (file: Buffer, { id, companyId, ...sealed }: SealedSecret & { id: string; companyId: string }) => openFile({ companyId, name: photoKeyName(id) }, file, sealed);
