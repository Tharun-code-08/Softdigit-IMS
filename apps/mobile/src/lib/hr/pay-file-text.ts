import { mayBeSaved } from '@/lib/hr/save-problem';

/** Why a file of payroll did not leave the phone. The server writes a file down before it sends it, so it can be made all the same. Words of this app alone. */
export const PAY_FILE_WORDS = {
  other: 'Another file is on its way. Try again in a moment.',
  locked: 'The file was made, but it did not leave this phone, because another page was opened, or the app was locked or closed meanwhile. Make it again.',
  made: 'The file was made and is written into the change history.',
  cannotHandOn: 'This phone could not share or save it.',
  notSaved: 'The file was made, but it is not on this phone: no folder was chosen, or the app was locked meanwhile.',
  lost: 'No file came back. It may have been made all the same, and then it is written into the change history. Try again.',
} as const;

/** For the files that somebody uploads with this phone: to the bank, or to the portal for PF. */
export const SAVE_WORDS = {
  label: 'Save on this phone',
  done: 'Saved on this phone',
  about: 'A file that you save on this phone stays in the folder that you choose until somebody deletes it, and other apps can read it there. Delete it once it is uploaded.',
} as const;

/** Puts these words in the place of an error after which the file can have been written down. Any other refusal stays as it is. */
export const lostAs = (words: string) => (error: unknown): unknown => (mayBeSaved(error) ? new Error(words) : error);

/** After the file had come: what went wrong is about this phone. `failed`: what is said without a reason, which would be that there is no file. */
export const notHandedOn = (why: string, failed: string): string => `${PAY_FILE_WORDS.made} ${why === failed ? PAY_FILE_WORDS.cannotHandOn : why}`;
