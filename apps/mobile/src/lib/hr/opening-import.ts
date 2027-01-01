import { MOST_IN_FILE } from '@/lib/hr/import-file';
import { people as peopleText } from '@/lib/hr/payroll-format';

/** The words for importing opening balances from Excel. The website's features/hr/leave/OpeningImportPage. */

/** `changed`: who had no number before, or another one. */
export type SavedOpening = { people: number; changed: number };

export const IMPORT_WORDS = {
  template: `It has a row for each person who works here on the first day, and a column for each leave type. An empty cell is 0. Your own row is missing unless you are the Owner. One file can hold at most ${MOST_IN_FILE} people.`,
  file: 'Only .xlsx, up to 2 MB. It is checked at once, and nothing is saved yet.',
  changed: 'Something changed here since the check. Nothing was saved. This is the new result.',
  correct: 'Correct them in Excel, save the file, and choose it again.',
  warnings: 'Look at the warnings first. They do not stop you.',
} as const;

export const notYetText = (errors: number) => `Nothing can be saved yet: ${errors} ${errors === 1 ? 'error' : 'errors'}`;
export const canSaveText = (people: number) => `The balances of ${peopleText(people)} can be saved`;
export const saveQuestion = (people: number) => ({
  title: `Save the opening balances of ${peopleText(people)}?`,
  message: 'Numbers that are here already are corrected, not added. After this the first day of leave and the start of the leave year stay as they are.',
  confirmLabel: 'Save them',
});
export const savedText = ({ people, changed }: SavedOpening) => ({
  title: `Opening balances of ${peopleText(people)} saved`,
  body: changed ? `${peopleText(changed)} had no number before, or another one.` : 'Every number was here already, so nothing changed.',
});
