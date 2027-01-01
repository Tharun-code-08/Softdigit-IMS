/**
 * Saves an in-progress form to device storage so a killed app, a crash or a
 * back press does not lose scanned lines. One draft per form per signed-in
 * user and company; drafts older than a week are dropped.
 */
export type DraftStorage = {
  getItem(key: string): Promise<string | null>;
  setItem(key: string, value: string): Promise<unknown>;
  removeItem(key: string): Promise<unknown>;
};

type Envelope<T> = { v: 1; savedAt: number; data: T };

export const DRAFT_MAX_AGE_MS = 7 * 24 * 60 * 60 * 1000;

/** The user id stays last: a sign-out finds a person's drafts by it (lib/auth/sign-out-rules). */
export function draftKey(form: string, user: { id?: string; companyId?: string | null } | null | undefined): string | null {
  return user?.id ? `form-draft:${user.companyId ?? 'none'}:${form}:${user.id}` : null;
}

/** Where an earlier version kept the same draft, without the company. */
function earlierKey(key: string): string | null {
  const [kind, company, ...rest] = key.split(':');
  // With no company known yet the draft stays where it is, to be moved once it is.
  return kind === 'form-draft' && company !== 'none' && rest.length >= 2 ? [kind, ...rest].join(':') : null;
}

/** Asked before a draft an earlier version kept, without its company, is moved to the open one. */
export type TakesDraft = (data: unknown) => boolean | Promise<boolean>;

/**
 * An earlier version kept one draft for every company, so it is taken only when it can be tied to the open one: the
 * person has just one, the form is about one record (only its company opens that form), or its shop is this company's.
 * `shopIds` gives null when the shops cannot be read: the draft then waits where it is. Reading them can take a while,
 * so it waits too when `filled` says that the form holds something by then: a restore would write over it.
 */
export async function takesEarlierDraft(
  key: string,
  data: unknown,
  person: { workspaces: number; shopIds: () => Promise<readonly string[] | null>; filled?: () => boolean },
): Promise<boolean> {
  // A record's form is named "kind:id", so its key has more than four parts.
  if (person.workspaces <= 1 || key.split(':').length > 4) return true;
  const kept = data as { shopId?: unknown; fromShopId?: unknown } | null | undefined;
  const shop = kept?.shopId || kept?.fromShopId;
  if (typeof shop !== 'string' || !shop) return false;
  const here = (await person.shopIds())?.includes(shop) ?? false;
  return here && !person.filled?.();
}

/** A draft an earlier version kept moves under the company's key the first time its form opens there. */
async function moveEarlierDraft(storage: DraftStorage, key: string, takes?: TakesDraft): Promise<string | null> {
  const from = earlierKey(key);
  const raw = from ? await storage.getItem(from) : null;
  if (!from || !raw) return null;
  if (takes && !(await takes((JSON.parse(raw) as Partial<Envelope<unknown>> | null)?.data))) return null;
  await storage.setItem(key, raw);
  await storage.removeItem(from);
  return raw;
}

export type KeptDraft<T> = { data: T; savedAt: number };

/** The draft of a form with the moment it was last written, or null. */
export async function readDraft<T>(
  storage: DraftStorage,
  key: string,
  now: number = Date.now(),
  takes?: TakesDraft,
): Promise<KeptDraft<T> | null> {
  try {
    const raw = (await storage.getItem(key)) ?? (await moveEarlierDraft(storage, key, takes));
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
    return { data: parsed.data as T, savedAt: parsed.savedAt };
  } catch {
    // Unreadable draft: better to start clean than to block the form.
    return null;
  }
}

export async function loadDraft<T>(storage: DraftStorage, key: string, now?: number, takes?: TakesDraft): Promise<T | null> {
  return (await readDraft<T>(storage, key, now, takes))?.data ?? null;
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
