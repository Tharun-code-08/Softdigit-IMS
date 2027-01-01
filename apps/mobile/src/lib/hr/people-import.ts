import type { CheckedFile } from '@/lib/hr/import-file';
import { people } from '@/lib/hr/payroll-format';

/** Adding many new people from an Excel file: what the server says of it, in words. The website's features/hr/import/ImportPage. */
export type CheckedPeople = CheckedFile & { /** Departments that the save would add. */ newDepartments: string[] };
export type SavedPeople = { people: number; departments: number; firstCode: string; lastCode: string };

export const IMPORT_TEXT = {
  intro: 'Add many new people at once from an Excel file. People who are here already stay as they are.',
  template: 'The sheet “How to” explains every column. Bank accounts, pay and leave do not belong in this file.',
  file: 'Only .xlsx, up to 2 MB. It is checked at once, and nothing is saved yet.',
  correct: 'Correct them in Excel, save the file, and choose it again.',
  warnings: 'Look at the warnings first. They do not stop you.',
  changedTitle: 'Something changed here since the check',
  changed: 'Nobody was saved. This is the new result.',
  noUndo: 'This cannot be undone in one step. Somebody who should not be here has to be archived.',
  offTitle: 'The import is not switched on',
  off: 'Once it is switched on for your company, you can add many people at once from an Excel file.',
};

/** What the check says, before anything is saved. */
export const checkedTitle = ({ errors, people: count }: Pick<CheckedPeople, 'errors' | 'people'>) =>
  errors > 0 ? `Nobody can be saved yet: ${errors} ${errors === 1 ? 'error' : 'errors'}` : `${people(count)} can be saved`;
export const departmentsNote = ({ newDepartments }: Pick<CheckedPeople, 'newDepartments'>): string | null =>
  newDepartments.length > 0 ? `New departments: ${newDepartments.join(', ')}. If one is only misspelt, correct it in the file.` : null;
/** What the save adds beside the people. */
export const departmentsToo = ({ newDepartments: names }: Pick<CheckedPeople, 'newDepartments'>): string | null =>
  names.length > 0 ? `${names.length === 1 ? 'The department' : 'The departments'} ${names.join(', ')} ${names.length === 1 ? 'is' : 'are'} added too.` : null;

export const savedTitle = ({ people: count }: Pick<SavedPeople, 'people'>) => `${people(count)} added`;
export const savedText = ({ people: count, departments, firstCode, lastCode }: SavedPeople, canInvite: boolean): string => [
  count === 1 ? `Employee number ${firstCode}.` : `The first row has the number ${firstCode}, the last one ${lastCode}.`,
  ...(departments > 0 ? [`New departments: ${departments}.`] : []),
  ...(canInvite ? ['Choose them in the list to invite them to the phone app.'] : []),
].join(' ');
