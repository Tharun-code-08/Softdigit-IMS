/**
 * Saves an in-progress form to device storage so a killed app, a crash or a
 * back press does not lose scanned lines. One draft per form per signed-in
 * user; drafts older than a week are dropped.
 */
export type DraftStorage = {
  getItem(key: string): Promise<string | null>;
  setItem(key: string, value: string): Promise<unknown>;
  removeItem(key: string): Promise<unknown>;
};

type Envelope<T> = { v: 1; savedAt: number; data: T };

export const DRAFT_MAX_AGE_MS = 7 * 24 * 60 * 60 * 1000;

export function draftKey(form: string, userId: string | null | undefined): string | null {
  return userId ? `form-draft:${form}:${userId}` : null;
}

export async function loadDraft<T>(
  storage: DraftStorage,
  key: string,
  now: number = Date.now(),
): Promise<T | null> {
  try {
    const raw = await storage.getItem(key);
    if (!raw) return null;
    const parsed = JSON.parse(raw) as Partial<Envelope<T>>;
    if (parsed?.v !== 1 || typeof parsed.savedAt !== 'number' || parsed.data === undefined) {
      await storage.removeItem(key);
      return null;
    }
    if (now - parsed.savedAt > DRAFT_MAX_AGE_MS) {
      await storage.removeItem(key);
      return null;
    }
    return parsed.data as T;
  } catch {
    // Unreadable draft: better to start clean than to block the form.
    return null;
  }
}

export async function saveDraft<T>(
  storage: DraftStorage,
  key: string,
  data: T,
  now: number = Date.now(),
): Promise<void> {
  const envelope: Envelope<T> = { v: 1, savedAt: now, data };
  await storage.setItem(key, JSON.stringify(envelope));
}

export async function clearDraft(storage: DraftStorage, key: string): Promise<void> {
  await storage.removeItem(key);
}
