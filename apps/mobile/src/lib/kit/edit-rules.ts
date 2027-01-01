import { describeError, NotSentError, type Refusal } from '@/lib/errors';
import { clashesOf, hasChanges, knownFields, onNewerRecord, typedOver, valuesOf, type JoinRules, type SameRules } from '@/lib/kit/form-values';
import { classifySaveError, NOT_FOUND_YET, STILL_OFFLINE } from '@/lib/save-once';

/**
 * Saving a change of a record. Sending the same change twice changes nothing more, so it needs no key: after a lost answer the
 * record is read again, and says whether it stands as asked. Pure rules, tested in edit-rules.test.ts; hooks/use-edit-form
 * uses them.
 */

/** A record as it was read: its values in the form, and its `updatedAt`. */
export type Opened<T> = { version: string; values: T };

export type EditChange<T> = {
  /** Only what the person has changed. */
  typed: Partial<T>;
  /** All of the form. */
  values: T;
  /** The record that was changed. Its `version` goes into the header `If-Unmodified-Since`, where the server compares it. */
  opened: Opened<T>;
};

/** For `send` with more than one request: the first went through, and a later one did not. The message says both. */
export class SavedInPart extends Error {}

export type EditEnd<T> =
  | { end: 'saved' }
  /** `now`: the record with the part that is saved, or null when it could not be read. */
  | { end: 'part'; message: string; now: Opened<T> | null }
  | { end: 'refused'; refusal: Refusal }
  /** Somebody else has changed it since it was opened. */
  | { end: 'changed'; now: Opened<T> | null }
  | { end: 'unknown'; note: string | null }
  /** The person did not want it after all. */
  | { end: 'stopped' };

export type EditDeps<T extends object> = {
  send: (change: EditChange<T>) => Promise<unknown>;
  /** Reads the record anew from the server. */
  read: () => Promise<Opened<T>>;
  isOnline: () => boolean;
  /** Said when there is no signal. */
  offline: string;
  same?: SameRules<T>;
  joins?: JoinRules<T>;
  /**
   * For a server that does not compare versions: the record is read before anything is sent, and the person is asked when
   * somebody else has changed the same fields since.
   */
  askFirst?: (clashes: (keyof T & string)[], now: T) => Promise<boolean>;
};

const stands = <T extends object>({ typed, opened }: EditChange<T>, now: Opened<T>, { same, joins }: Pick<EditDeps<T>, 'same' | 'joins'>) =>
  !hasChanges(onNewerRecord(now.values, typedOver(typed, opened.values, now.values, joins), same));

/** The header for a route that compares versions. An older server does not look at it. */
export const unmodifiedSince = (version: string): Record<string, string> => ({ 'If-Unmodified-Since': version });

/**
 * Sends a change over the version that the form was opened with. A record can have a new version although nothing in the form is
 * another thing, such as after its first PDF: then the change is sent once more over that one, and nobody is asked. `same`: as in
 * hooks/use-edit-form.
 */
export async function sendOver<T extends object>({ opened }: EditChange<T>, { read, patch, same }: { read: () => Promise<Opened<T>>; patch: (headers: Record<string, string>) => Promise<unknown>; same?: SameRules<T> }): Promise<unknown> {
  try {
    return await patch(unmodifiedSince(opened.version));
  } catch (error) {
    const now = isChangedMeanwhile(error) ? await read().catch(() => null) : null;
    if (!now || now.version === opened.version || hasChanges(onNewerRecord(now.values, opened.values, same))) throw error;
    return patch(unmodifiedSince(now.version));
  }
}

/** Also the words of a server that has no code for it yet. */
export function isChangedMeanwhile(error: unknown): boolean {
  const { code, status, message } = describeError(error);
  return code === 'RECORD_CHANGED' || (status === 409 && /modified by another user/i.test(message));
}

/** `wasUnknown`: it was sent before, and no answer came back. */
export async function saveEdit<T extends object>(change: EditChange<T>, deps: EditDeps<T>, wasUnknown = false): Promise<EditEnd<T>> {
  const { send, read, askFirst, same, joins } = deps;
  const notSent = (error: unknown): EditEnd<T> => {
    const refusal = describeError(error);
    return wasUnknown ? { end: 'unknown', note: refusal.message } : { end: 'refused', refusal };
  };
  if (!deps.isOnline()) return notSent(new NotSentError(wasUnknown ? STILL_OFFLINE : deps.offline));
  let sent = change;
  if (askFirst) {
    let now: Opened<T>;
    try {
      now = await read();
    } catch (error) {
      return notSent(error);
    }
    if (wasUnknown && stands(change, now, deps)) return { end: 'saved' };
    const clashes = clashesOf(change.opened.values, now.values, change.typed, same, joins);
    if (clashes.length > 0 && !(await askFirst(clashes, now.values))) return { end: 'stopped' };
    const typed = typedOver(change.typed, change.opened.values, now.values, joins);
    sent = { typed, values: valuesOf(now.values, typed), opened: now };
  }
  try {
    await send(sent);
    return { end: 'saved' };
  } catch (error) {
    return afterFailure(error, sent, deps, wasUnknown);
  }
}

async function afterFailure<T extends object>(error: unknown, sent: EditChange<T>, deps: EditDeps<T>, wasUnknown: boolean): Promise<EditEnd<T>> {
  const { read, askFirst } = deps;
  const isPart = error instanceof SavedInPart;
  const isChanged = isChangedMeanwhile(error);
  const refused: EditEnd<T> | null = !isPart && classifySaveError(error, wasUnknown).end === 'refused' ? { end: 'refused', refusal: describeError(error) } : null;
  // Nothing of it can be there, so there is nothing to look up.
  if (refused && !isChanged && !wasUnknown) return refused;
  const now = await read().catch(() => null);
  if (isPart) return { end: 'part', message: error.message, now };
  // Also after "somebody has changed it": that was the own save, of which the answer got lost.
  if (now && stands(sent, now, deps)) return { end: 'saved' };
  if (isChanged) return { end: 'changed', now };
  if (refused) return refused;
  return now ? notThere(now, sent, askFirst !== undefined) : { end: 'unknown', note: null };
}

/** Nothing of it is in the record. When that is another version by now, what may still be on its way is refused. */
const notThere = <T extends object>(now: Opened<T>, sent: EditChange<T>, readsFirst: boolean): EditEnd<T> =>
  !readsFirst && now.version !== sent.opened.version ? { end: 'changed', now } : { end: 'unknown', note: NOT_FOUND_YET };

/** "Check" after a lost answer. */
export async function checkEdit<T extends object>(sent: EditChange<T>, deps: EditDeps<T>): Promise<EditEnd<T>> {
  const { read, isOnline, askFirst } = deps;
  if (!isOnline()) return { end: 'unknown', note: STILL_OFFLINE };
  try {
    const now = await read();
    return stands(sent, now, deps) ? { end: 'saved' } : notThere(now, sent, askFirst !== undefined);
  } catch (error) {
    return { end: 'unknown', note: `Couldn’t check. ${describeError(error).message}` };
  }
}

/** The draft of a change: only what was typed, with the record it was typed over. */
export type KeptEdit<T> = { version: string; began: T; typed: Partial<T> };

const isKept = (kept: unknown): kept is KeptEdit<object> => {
  const { version, began, typed } = (kept ?? {}) as Partial<Record<keyof KeptEdit<object>, unknown>>;
  return typeof version === 'string' && typeof began === 'object' && began !== null && typeof typed === 'object' && typed !== null;
};

/**
 * What a kept draft still changes in the record as it is now, or null when that is nothing: it was saved after all. `since`: the
 * record it was typed over, when that is an older one. Then the person says whether the changes stay.
 */
export function draftOver<T extends object>(kept: unknown, opened: Opened<T>, same?: SameRules<T>, joins?: JoinRules<T>): { typed: Partial<T>; since: Opened<T> | null } | null {
  if (!isKept(kept)) return null;
  const began = { ...opened.values, ...knownFields(opened.values, kept.began) };
  const typed = onNewerRecord(opened.values, typedOver(knownFields(opened.values, kept.typed), began, opened.values, joins), same);
  if (!hasChanges(typed)) return null;
  return { typed, since: kept.version === opened.version ? null : { version: kept.version, values: began } };
}

/** "You both changed: Lines, Remarks." */
export function bothChangedText(clashes: readonly string[], labels: Record<string, string>): string {
  const named = clashes.flatMap((name) => labels[name] ?? []);
  return named.length > 0 ? ` You both changed: ${named.join(', ')}.` : '';
}
export const meanwhileText = (what: string, isDraft: boolean) =>
  `${isDraft ? `This ${what} was changed since.` : `Somebody changed this ${what} while you were typing.`} Keep your changes, or start from the ${what} as it is now?`;
