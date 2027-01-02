/**
 * Pictures that another app shares with this one, such as a bill from WhatsApp: to whom they may be shown, and which of them can be read. Pure, tested
 * in shared-files.test.ts. The phone's side is lib/share-in.
 */
import { SHARE_WORDS } from '@/lib/assistant-words';
import { usablePhoto, type LocalPhoto } from '@/lib/chat-photos';

/** So long something that was shared waits for a sign-in. Later somebody else may be the one who signs in. */
const HOLD_MS = 10 * 60_000;

export type ShareNow = {
  isSignedIn: boolean;
  /** They are only known from what the phone has kept (`isUnconfirmed` of the sign-in). */
  isUnconfirmed: boolean;
  needsSetup: boolean;
  /** They work only for HR, or belong in the HR app. */
  isForHr: boolean;
  /** The pages of the signed-in app are there. */
  isIn: boolean;
  isLocked: boolean;
  /** How long it has waited for somebody to sign in. 0 when somebody was signed in as it came. */
  heldMs: number;
};
/** `hold`: for a sign-in. `wait`: for the app lock, the server's word or the first page. `late`, `setup` and `hr`: it goes, with the reason. */
export type ShareStep = 'hold' | 'wait' | 'open' | 'late' | 'setup' | 'hr';

export function shareStep({ isSignedIn, isUnconfirmed, needsSetup, isForHr, isIn, isLocked, heldMs }: ShareNow): ShareStep {
  if (heldMs > HOLD_MS) return 'late';
  if (!isSignedIn) return 'hold';
  // The role or the set-up can be another one by now.
  if (isUnconfirmed && (needsSetup || isForHr)) return 'wait';
  if (needsSetup) return 'setup';
  if (isForHr) return 'hr';
  return isIn && !isLocked ? 'open' : 'wait';
}

/** Which share it is: the addresses that the other app gave, and the number of its arrival, as an app can give every picture the same address. Null for none. */
export const shareId = (shared: readonly { value: string }[], arrival: number): string | null => (shared.length > 0 ? [arrival, ...shared.map(({ value }) => value)].join('\n') : null);

/** The app's name on the phone, which the addresses of its own files begin with. share-build.test.ts holds it to app.config. */
export const OWN_PACKAGE = 'com.softdigit.retailims';
const HANDED_OVER = /^content:\/\/(?:\d+@)?([\w.-]+)\//;

/** Why what was shared is not opened, or null. Said before any of it is copied: it has to be pictures, and files that the other app itself hands over. */
export function refusedShare(shared: readonly { value: string; mimeType?: string }[]): string | null {
  if (shared.length === 0) return null;
  if (!shared.some(({ mimeType }) => /^image\//i.test(mimeType ?? 'image/*'))) return SHARE_WORDS.noPicture;
  const isTheirs = ({ value }: { value: string }) => {
    const from = HANDED_OVER.exec(value)?.[1];
    return from !== undefined && from !== OWN_PACKAGE && !from.startsWith(`${OWN_PACKAGE}.`);
  };
  return shared.every(isTheirs) ? null : SHARE_WORDS.notOpened;
}

/** So many are copied to the phone at most, although only the first few are read. */
export const MOST_AT_ONCE = 10;

/** One copy on the phone. `size` 0: nothing is there, although the library names a file. */
export type SharedFile = { uri: string; mime: string | null; size: number };

/** The library writes `file:/data/…`, and the rest of the app `file:///data/…`. */
export const fileAddress = (uri: string): string => uri.replace(/^file:\/*/i, 'file:///');

/** Kinds that other apps name in their own way. `image/*`: any picture, and the bytes say which. */
const KINDS: Record<string, string> = { 'image/jpeg': 'image/jpeg', 'image/jpg': 'image/jpeg', 'image/pjpeg': 'image/jpeg', 'image/*': 'image/jpeg', 'image/png': 'image/png', 'image/x-png': 'image/png' };

/** A shared picture as a page, or why it is none. `largest`: what the server takes, in bytes. */
export function sharedPhoto({ uri, mime, size }: SharedFile, largest: number): { photo: LocalPhoto } | { problem: string } {
  const named = (mime ?? 'image/*').split(';')[0].trim().toLowerCase();
  if (!named.startsWith('image/')) return { problem: SHARE_WORDS.noPicture };
  const mimeType = Object.prototype.hasOwnProperty.call(KINDS, named) ? KINDS[named] : undefined;
  if (!mimeType) return { problem: SHARE_WORDS.otherKind };
  if (size <= 0) return { problem: SHARE_WORDS.notOpened };
  return usablePhoto({ uri: fileAddress(uri), mimeType, fileSize: size }, largest);
}
