import type { EmploymentType, HrFatherOrHusband, HrLegalGroup } from '@prisma/client';
import { tidy } from '../../common/spreadsheets/first-sheet';
import type { SecretField } from '../employees/employee-secrets';
import { GENDERS } from '../employees/person-fields';

/** The file with new employees: its columns, the words they take, and its limits. The website and the template say the same. */
export const MOST_PEOPLE = 500;
export const MAX_IMPORT_BYTES = 2 * 1024 * 1024;

/** The columns of the template. They are found by their header, in any order. */
export const COLUMNS = [
  { name: 'Employee number', example: 'Example 1', about: 'Leave it empty to number the person automatically.' },
  { name: 'Full name', example: 'Priya Raman', about: 'Needed.' },
  { name: 'Father’s or husband’s name', example: 'Raman K', about: 'Needs the next column too.' },
  { name: 'Father or husband', example: 'Father', about: 'Father or Husband.' },
  { name: 'Gender', example: 'Female', about: 'Female, Male or Other.' },
  { name: 'Date of birth', example: '14/08/1996', about: 'Day, month, year.' },
  { name: 'Mobile number', example: '9000000142', about: 'Type it as text. Without it the person cannot use the phone app.' },
  { name: 'Email', example: 'priya.raman@example.com', about: '' },
  { name: 'Address', example: '12 Example Street, Chennai', about: '' },
  { name: 'Emergency contact', example: 'Raman K, 9000000187', about: '' },
  { name: 'PAN', example: '', about: 'Five letters, four digits and a letter.' },
  { name: 'PF number', example: '', about: 'The 12 digits of the UAN, as text.' },
  { name: 'ESI number', example: '', about: '10 digits, as text.' },
  { name: 'Aadhaar last four digits', example: '', about: 'Only the last four, never the whole number.' },
  { name: 'Joining day', example: '04/03/2024', about: 'Needed. Day, month, year.' },
  { name: 'Shop', example: '', about: 'As it is called on the website.' },
  { name: 'Department', example: 'Sales', about: 'A new one is added when you save.' },
  { name: 'Designation', example: 'Sales Associate', about: '' },
  { name: 'Manager', example: '', about: 'The employee number, or the full name if only one person has it.' },
  { name: 'Employment type', example: 'Full time', about: 'Full time, Part time, Contract or Intern. Empty means full time.' },
  { name: 'Legal group', example: 'Worker', about: 'Manager, Supervisor, Worker or Mainly travelling.' },
  { name: 'Apprentice', example: 'No', about: 'Yes or No. Empty means no.' },
] as const;
export type ColumnName = (typeof COLUMNS)[number]['name'];

/** Only for people who may see these numbers. For everybody else they are not in the template. */
export const PRIVATE_COLUMNS = {
  PAN: 'panNumber', 'PF number': 'uanNumber', 'ESI number': 'esiNumber', 'Aadhaar last four digits': 'aadhaarLast4',
} as const satisfies Partial<Record<ColumnName, SecretField>>;
export type PrivateColumn = keyof typeof PRIVATE_COLUMNS;
export const isPrivateColumn = (name: ColumnName): name is PrivateColumn => name in PRIVATE_COLUMNS;
export const columnsFor = (mayPrivate: boolean) => COLUMNS.filter(({ name }) => mayPrivate || !isPrivateColumn(name));

/** The words of the template, and what each stands for. */
export const RELATIVES: Record<string, HrFatherOrHusband> = { Father: 'FATHER', Husband: 'HUSBAND' };
export const GENDER_WORDS: Record<string, string> = Object.fromEntries(GENDERS.map((gender) => [gender, gender]));
export const EMPLOYMENT_TYPES: Record<string, EmploymentType> = { 'Full time': 'FULL_TIME', 'Part time': 'PART_TIME', Contract: 'CONTRACT', Intern: 'INTERN' };
export const LEGAL_GROUPS: Record<string, HrLegalGroup> = { Manager: 'MANAGER', Supervisor: 'SUPERVISOR', Worker: 'WORKER', 'Mainly travelling': 'TRAVELLING' };
export const APPRENTICE: Record<string, boolean> = { Yes: true, No: false };

/** What looks the same is the same: capital letters, the number of spaces and signs that nobody sees make no difference. */
export const same = (text: string) => tidy(text).replace(/\s+/g, ' ').toLowerCase();
