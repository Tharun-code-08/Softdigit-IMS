/**
 * What a sign-out removes from the phone and what it keeps, with no native imports: tested in
 * sign-out-rules.test.ts.
 */
import { countedText, totalOf, type WaitingRow, type WaitingWork } from '@/lib/waiting-rules';

/** What the person chose for work the server has not answered for. */
export type UnsentChoice = 'keep' | 'delete';

/** `all`: what waits to be sent, in every company of the person. `unconfirmed`: saves that got no answer. `isWhole`: all of it could be read. */
export type HeldWork = Pick<WaitingWork, 'all' | 'elsewhere' | 'maybeThere' | 'isWhole'> & { unconfirmed: number };
/** When the phone could not say what it holds. */
export const NOT_READ: HeldWork = { all: [], elsewhere: 0, maybeThere: 0, unconfirmed: 0, isWhole: false };
export const isHeld = ({ all, unconfirmed }: HeldWork): boolean => totalOf(all) + unconfirmed > 0;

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

/** The warning before deleting work the server may already have. */
export function lookFirstWords({ unconfirmed, maybeThere }: Pick<HeldWork, 'unconfirmed' | 'maybeThere'>): string {
  return unconfirmed + maybeThere > 0 ? 'Some of it may already be on the server: look there before entering it again.' : '';
}

/** Rows a sign-out takes off the phone: what was sent, and the rest only when the person chose so. */
export function removedAtSignOut(row: Pick<WaitingRow, 'owner' | 'state'>, userId: string, choice: UnsentChoice): boolean {
  return row.owner.startsWith(`${userId}:`) && (row.state === 'done' || choice === 'delete');
}

/** "2 documents not sent yet, and 1 save without an answer"; empty when nothing is held. */
export function heldWords({ all, unconfirmed }: Pick<HeldWork, 'all' | 'unconfirmed'>): string {
  const parts: string[] = [];
  if (all.length > 0) parts.push(`${countedText(all)} not sent yet`);
  if (unconfirmed > 0) parts.push(`${unconfirmed} save${unconfirmed === 1 ? '' : 's'} without an answer`);
  return parts.join(', and ');
}

/** Said before a sign-out, also when nothing else is held: what cannot be read is not taken off the phone either. */
export const NOT_READ_WORDS = 'Some of what waits on this phone could not be read. It stays here when you sign out.';

/** What a sign-out takes off the phone, what can be kept, and what can be sent before it. */
export function signOutWords(work: HeldWork, isOnline: boolean): string {
  const { all, elsewhere, isWhole } = work;
  return [
    isHeld(work) ? `This phone has ${heldWords(work)}. What you keep waits here until you sign in again. Other drafts and downloaded files are removed.` : 'Your drafts and downloaded files are removed from this phone.',
    totalOf(all) > elsewhere && !isOnline ? 'You’re offline, so nothing can be sent now.' : '',
    elsewhere > 0 ? `Of what is not sent yet, ${elsewhere} wait${elsewhere === 1 ? 's' : ''} in another workspace and ${elsewhere === 1 ? 'is' : 'are'} sent after switching there.` : '',
    isWhole ? '' : NOT_READ_WORDS,
  ].filter(Boolean).join(' ');
}

/** Where lib/hr/share-file puts a file of HR while it is shared. */
export const HR_FILES_FOLDER = 'hr-files';
/** The folder of the phone's network client. The app keeps nothing in it (api/client). */
export const NETWORK_FOLDER = 'http-cache';
/** Files of comments: the ones that were picked to be sent, and the ones that were opened. */
export const COMMENT_FILES_FOLDER = 'comment-files';
/** In small letters. The others are those of the phone's own parts: paper, photos, scanned pages, photos made smaller, and files shared with the app. */
const PERSONAL_FOLDERS = ['print', 'imagepicker', 'documentpicker', 'camera', 'documentscanner', 'imagemanipulator', 'expo-sharing', COMMENT_FILES_FOLDER, HR_FILES_FOLDER, NETWORK_FOLDER];

/** Whether something in the app's cache folder is a business paper or a photo the app put there. */
export function isPersonalCacheEntry(name: string, isFolder: boolean): boolean {
  if (isFolder) return PERSONAL_FOLDERS.includes(name.toLowerCase());
  return /\.(pdf|jpe?g|png|webp|heic|csv|xlsx|txt|zip)$/i.test(name);
}
