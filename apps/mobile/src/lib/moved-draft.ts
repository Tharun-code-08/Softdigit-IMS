import type { DraftStorage } from '@/lib/form-draft';

/**
 * A draft that an earlier version of the app kept under a name of its own goes to where its form looks for it now (`draftKey`). A
 * newer one that is there already stays. What cannot be moved waits where it is. Tested in moved-draft.test.ts.
 */
export async function moveDraft(storage: DraftStorage, from: string, to: string): Promise<void> {
  try {
    const kept = await storage.getItem(from);
    if (kept === null) return;
    if ((await storage.getItem(to)) === null) await storage.setItem(to, kept);
    await storage.removeItem(from);
  } catch {
    // The form opens without it, and it is tried again the next time.
  }
}
