/**
 * Room on the phone for what the server does not have yet: documents and steps that wait, drafts, and saves without an answer. All that
 * the app keeps shares one store of a fixed size. So when such work cannot be written, the copies of what was read from the server go (the lists,
 * the work copy, and the sheets of stock counts), and it is written once more. They come back by themselves as something is read again.
 */
import AsyncStorage from '@react-native-async-storage/async-storage';
import type { DraftStorage } from '@/lib/form-draft';
import { countSheets } from '@/lib/count-store';
import { asyncStoragePersister } from '@/lib/query-client';
import { workCopy } from '@/lib/work-copy-store';

export const NO_ROOM_WORDS = 'This phone has no room left, so nothing was saved. Free some space, then save again.';

/** Only on the phone: what the open pages show stays in the memory, and the settings that a document is saved under with it. */
async function makeRoom(): Promise<void> {
  try {
    await asyncStoragePersister.removeClient();
  } catch {
    // The second try says whether there is room.
  }
  await Promise.all([workCopy.freeRoom(), countSheets.freeRoom()]);
}

export async function keepWork<T>(write: () => Promise<T>): Promise<T> {
  try {
    return await write();
  } catch {
    await makeRoom();
  }
  try {
    return await write();
  } catch (cause) {
    throw new Error(NO_ROOM_WORDS, { cause });
  }
}

/** The store of the phone for work that is nowhere else. What can be read or chosen again is written to AsyncStorage itself. */
export const workStorage: DraftStorage = {
  getItem: (key) => AsyncStorage.getItem(key),
  setItem: (key, value) => keepWork(() => AsyncStorage.setItem(key, value)),
  removeItem: (key) => AsyncStorage.removeItem(key),
};
