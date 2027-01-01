/**
 * What a sign-out removes from the phone and what it keeps, with no native imports: tested in
 * sign-out-rules.test.ts.
 */

/** What the person chose for work the server has not answered for. */
export type UnsentChoice = 'keep' | 'delete';

/**
 * `unsent`: queued documents not sent. `unconfirmed`: saves that got no answer. Of the unsent ones,
 * `maybeThere` may already be on the server, `elsewhere` wait in another of the person's companies, and
 * `steps` were done in the CRM and are no documents.
 */
export type HeldWork = { unsent: number; unconfirmed: number; maybeThere?: number; elsewhere?: number; steps?: number };

/** What is kept for the convenience of one person: the shop they work in, and whom they have picked lately. It goes as a draft does. */
const THEIR_OWN = new Set(['form-draft', 'working-shop', 'recent-picks']);

/** A stored key of this person's: a half-filled form or the like, or a save whose end is not known. */
export function storedKind(key: string, userId: string): 'draft' | 'save' | null {
  const parts = key.split(':');
  if (THEIR_OWN.has(parts[0])) return parts.length > 2 && parts[parts.length - 1] === userId ? 'draft' : null;
  if (parts[0] === 'record-payment') return parts[1] === userId ? 'draft' : null;
  if (parts[0] === 'save-once') return parts.length > 3 && parts[2] === userId ? 'save' : null;
  return null;
}

/** A draft whose save got no answer: it holds the key that stops the same save being made twice. */
export function holdsUnconfirmedSave(raw: string | null): boolean {
  if (!raw) return false;
  try {
    return (JSON.parse(raw) as { data?: { unconfirmed?: unknown } } | null)?.data?.unconfirmed === true;
  } catch {
    return false;
  }
}

/** This person's stored forms: plain drafts, and the ones that stand for a save without an answer. */
export function planStoredWork(entries: ReadonlyArray<readonly [string, string | null]>, userId: string): { drafts: string[]; unconfirmed: string[] } {
  const drafts: string[] = [];
  const unconfirmed: string[] = [];
  for (const [key, raw] of entries) {
    const kind = storedKind(key, userId);
    if (!kind) continue;
    (kind === 'save' || holdsUnconfirmedSave(raw) ? unconfirmed : drafts).push(key);
  }
  return { drafts, unconfirmed };
}

type QueuedRow = { owner: string; state: string };

/** A queued row is marked "person:shop". */
const isTheirs = (row: QueuedRow, userId: string) => row.owner.startsWith(`${userId}:`);

export function unsentRows(rows: readonly QueuedRow[], userId: string): number {
  return rows.filter((row) => isTheirs(row, userId) && row.state !== 'done').length;
}

/** Unsent rows the server may hold all the same: a send that got no answer, or saved and not yet posted. */
export function maybeThereRows(rows: readonly (QueuedRow & { unanswered?: boolean; documentId?: string })[], userId: string): number {
  return rows.filter((row) => isTheirs(row, userId) && row.state !== 'done' && (row.unanswered === true || !!row.documentId)).length;
}

/** Unsent rows of another company, which cannot be sent while this one is open. */
export function elsewhereRows(rows: readonly (QueuedRow & { companyId?: string })[], userId: string, companyId: string | null | undefined): number {
  return rows.filter((row) => isTheirs(row, userId) && row.state !== 'done' && !!row.companyId && row.companyId !== companyId).length;
}

/** The warning before deleting work the server may already have. */
export function lookFirstWords({ unconfirmed, maybeThere = 0 }: HeldWork): string {
  return unconfirmed + maybeThere > 0 ? 'Some of it may already be on the server: look there before entering it again.' : '';
}

/** Rows a sign-out takes off the phone: what was sent, and the rest only when the person chose so. */
export function removedAtSignOut(row: QueuedRow, userId: string, choice: UnsentChoice): boolean {
  return isTheirs(row, userId) && (row.state === 'done' || choice === 'delete');
}

/** What the unsent ones are called together: a call or a note of the CRM is no document. */
export const unsentNoun = ({ steps = 0 }: Pick<HeldWork, 'steps'>): string => (steps > 0 ? 'thing' : 'document');

/** "2 documents not sent yet and 1 save without an answer"; empty when nothing is held. */
export function heldWords({ unsent, unconfirmed, steps }: HeldWork): string {
  const parts: string[] = [];
  if (unsent > 0) parts.push(`${unsent} ${unsentNoun({ steps })}${unsent === 1 ? '' : 's'} not sent yet`);
  if (unconfirmed > 0) parts.push(`${unconfirmed} save${unconfirmed === 1 ? '' : 's'} without an answer`);
  return parts.join(' and ');
}

/** Where lib/hr/share-file puts a file of HR while it is shared. */
export const HR_FILES_FOLDER = 'hr-files';
/** The folder of the phone's network client. The app keeps nothing in it (api/client). */
export const NETWORK_FOLDER = 'http-cache';
const PERSONAL_FOLDERS = ['print', 'imagepicker', 'documentpicker', 'camera', HR_FILES_FOLDER, NETWORK_FOLDER];

/** Whether something in the app's cache folder is a business paper or a photo the app put there. */
export function isPersonalCacheEntry(name: string, isFolder: boolean): boolean {
  if (isFolder) return PERSONAL_FOLDERS.includes(name.toLowerCase());
  return /\.(pdf|jpe?g|png|webp|heic|csv|xlsx|txt|zip)$/i.test(name);
}
