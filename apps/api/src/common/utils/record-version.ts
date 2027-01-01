import { BadRequestException, ConflictException } from '@nestjs/common';

/** The code of a refused edit: the record is no longer as the person opened it. */
export const RECORD_CHANGED = 'RECORD_CHANGED';

/**
 * The moment in an editing form's `If-Unmodified-Since` header: the `updatedAt` of the record it was opened with. Null
 * for a caller that does not say what it opened.
 */
export function unmodifiedSince(value: string | undefined): Date | null {
  if (!value?.trim()) return null;
  const at = new Date(value);
  if (Number.isNaN(at.getTime())) throw new BadRequestException('If-Unmodified-Since must be the updatedAt of the record');
  return at;
}

/**
 * Finds the record only as it was at `since`. Answers give the time to the millisecond and the database may keep
 * microseconds, so this is the whole millisecond. Without a time every version fits.
 */
export function asOf(since: Date | null): { updatedAt?: { gte: Date; lt: Date } } {
  return since ? { updatedAt: { gte: since, lt: new Date(since.getTime() + 1) } } : {};
}

export const recordChanged = (message: string) => new ConflictException({ code: RECORD_CHANGED, message });

/** Refuses a record that is already another than the one opened, before anything else is said about it. */
export function assertAsOf(updatedAt: Date | string, since: Date | null, message: string): void {
  if (since && new Date(updatedAt).getTime() !== since.getTime()) throw recordChanged(message);
}
