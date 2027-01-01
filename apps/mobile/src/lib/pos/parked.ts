/**
 * Unconfirmed sales set aside so that the next buyer can be served. Each is kept as the shared saver
 * keeps an unfinished save (lib/save-once), under a form name of its own, so it can be checked or
 * charged again with the same key. Tested in parked.test.ts.
 */
import type { DraftStorage } from '@/lib/form-draft';
import { saveRecordKey, type SaveRecord } from '@/lib/save-once';

const PARKED = 'pos-parked:';

export const parkedForm = (key: string) => `${PARKED}${key}`;

/** The form names of one person's parked sales, out of everything the phone keeps. */
export function parkedForms(storageKeys: readonly string[], companyId: string | null | undefined, userId: string | null | undefined): string[] {
  const prefix = saveRecordKey(companyId, userId, PARKED);
  if (!prefix) return [];
  return storageKeys.filter((k) => k.startsWith(prefix)).map((k) => `${PARKED}${k.slice(prefix.length)}`);
}

/** Sets a sale aside. False when the phone could not keep it: the sale must then stay where it is. */
export async function parkSale<B>(storage: DraftStorage, companyId: string | null | undefined, userId: string | null | undefined, record: SaveRecord<B>): Promise<boolean> {
  const at = saveRecordKey(companyId, userId, parkedForm(record.key));
  if (!at) return false;
  try {
    await storage.setItem(at, JSON.stringify(record));
    return true;
  } catch {
    return false;
  }
}
