import AsyncStorage from '@react-native-async-storage/async-storage';
import { Directory, Paths } from 'expo-file-system';
import { elsewhereRows, isPersonalCacheEntry, maybeThereRows, planStoredWork, removedAtSignOut, storedKind, unsentRows, type HeldWork, type UnsentChoice } from '@/lib/auth/sign-out-rules';
import { crmSteps } from '@/lib/crm/send-steps';
import { warehouseQueue } from '@/lib/warehouse-queue';

/**
 * The phone's side of a sign-out the person asked for: what is still held, and the removal of their
 * forms, queued rows and files. A sign-in that simply ended (password changed, expired) removes
 * none of this, so no work is lost when the same person signs in again.
 */

async function storedWork(userId: string): Promise<{ drafts: string[]; unconfirmed: string[] }> {
  const keys = (await AsyncStorage.getAllKeys()).filter((key) => storedKind(key, userId) !== null);
  return planStoredWork(keys.length ? await AsyncStorage.multiGet(keys) : [], userId);
}

export async function readHeldWork(userId: string, companyId?: string | null): Promise<HeldWork> {
  const [documents, steps, stored] = await Promise.all([warehouseQueue.list(), crmSteps.list(), storedWork(userId)]);
  const rows = [...documents, ...steps];
  return {
    unsent: unsentRows(rows, userId),
    steps: unsentRows(steps, userId),
    unconfirmed: stored.unconfirmed.length,
    maybeThere: maybeThereRows(rows, userId),
    elsewhere: companyId ? elsewhereRows(rows, userId, companyId) : 0,
  };
}

function removeCachedFiles(): void {
  for (const entry of Paths.cache.list()) {
    if (!isPersonalCacheEntry(entry.name, entry instanceof Directory)) continue;
    try {
      entry.delete();
    } catch {
      // In use: it goes at the next sign-out.
    }
  }
}

/** Each part is tried on its own: one that fails does not leave the others behind. */
export async function removePersonalData(userId: string | null | undefined, choice: UnsentChoice): Promise<void> {
  const parts: Array<() => Promise<unknown>> = [
    async () => {
      if (!userId) return;
      const work = await storedWork(userId);
      const keys = choice === 'delete' ? [...work.drafts, ...work.unconfirmed] : work.drafts;
      if (keys.length) await AsyncStorage.multiRemove(keys);
    },
    async () => {
      // Through the queue, in one write, so that its own writes are not raced.
      if (userId) await warehouseQueue.removeWhere((row) => removedAtSignOut(row, userId, choice));
    },
    async () => {
      // What was done in the CRM names customers and their numbers.
      if (userId) await crmSteps.removeWhere((row) => removedAtSignOut(row, userId, choice));
    },
    async () => removeCachedFiles(),
  ];
  for (const part of parts) await part().catch(() => undefined);
}
