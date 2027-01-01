import { formatMonth } from '@/lib/hr/dates';
import { MOST_IN_FILE, type CheckedFile } from '@/lib/hr/import-file';
import { people as peopleText } from '@/lib/hr/payroll-format';

/** The words for importing opening totals from Excel. The website's features/hr/payroll/opening/OpeningTotalsImportPage. Those of the opening balances of leave are in opening-import. */

/** `changed`: how many people have other totals now, or none. */
export type CheckedTotals = CheckedFile & { changed: number };
export type SavedTotals = { people: number; changed: number };

export const TOTALS_IMPORT = {
  path: '/payroll/opening-totals',
  file: 'Only .xlsx, up to 2 MB. It is checked at once, and nothing is saved yet.',
  changedTitle: 'Something changed here since the check',
  changed: 'Nothing was saved. This is the new result.',
  correct: 'Correct them in Excel, save the file, and choose it again.',
  warnings: 'Look at the warnings first. They do not stop you.',
} as const;
export const importAbout = (month: string) => `What each person was paid before ${formatMonth(month)}, the first month of the new payroll.`;
export const templateText = (month: string) =>
  `It has a row for each person who works here in ${formatMonth(month)} and did before, without amounts that are saved here. Its second sheet says what belongs in each column. Your own row is missing unless you are the Owner. One file can hold at most ${MOST_IN_FILE} people.`;
export const checkedTitle = ({ errors, people }: Pick<CheckedTotals, 'errors' | 'people'>) =>
  errors > 0 ? `Nothing can be saved yet: ${errors} ${errors === 1 ? 'error' : 'errors'}` : `The opening totals of ${peopleText(people)} can be saved`;
export const saveQuestion = (people: number) => ({
  title: `Save the opening totals of ${peopleText(people)}?`,
  message: 'People and amounts that are here already are corrected, not added. An empty cell leaves what is saved.',
  confirmLabel: 'Save them',
});
export const savedText = ({ people, changed }: SavedTotals) => ({
  title: `Opening totals of ${peopleText(people)} saved`,
  body: changed > 0 ? `${peopleText(changed)} had none before, or other amounts.` : 'Every amount was here already, so nothing changed.',
});
