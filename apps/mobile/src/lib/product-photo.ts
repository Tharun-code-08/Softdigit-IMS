/** The photo of a product: what the server takes, and what is said. Pure, tested in product-photo.test.ts. */
import { describeError } from '@/lib/errors';

/** POST /products/:id/image takes no larger one. */
export const MAX_PRODUCT_PHOTO_BYTES = 8 * 1024 * 1024;
/** On a slow connection a photo takes longer than a form. */
export const PRODUCT_PHOTO_TIMEOUT_MS = 60_000;

/** Why a photo did not arrive. Sending it again replaces the one that is there, so that does no harm. */
export function photoProblem(error: unknown): string {
  const { message, status, noAnswer } = describeError(error, 'Image upload failed');
  if (noAnswer) return 'We couldn’t tell whether the photo arrived. Send it again.';
  return status === 413 ? 'Image upload failed. The photo is larger than 8 MB.' : message;
}
