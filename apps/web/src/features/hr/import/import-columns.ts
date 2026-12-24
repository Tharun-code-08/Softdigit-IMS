import { EMPLOYMENT_TYPES } from '../employees/employee-status';

export const MOST_PEOPLE = 500;
export const MOST_BYTES = 2 * 1024 * 1024;
export const FILE_KIND = '.xlsx';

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
  { name: 'PAN', example: '', about: '' },
  { name: 'PF number', example: '', about: 'The 12 digits of the UAN, as text.' },
  { name: 'ESI number', example: '', about: '10 digits, as text.' },
  { name: 'Aadhaar last four digits', example: '', about: 'Only the last four, never the whole number.' },
  { name: 'Joining day', example: '04/03/2024', about: 'Needed. Day, month, year.' },
  { name: 'Shop', example: 'Anna Nagar shop', about: 'As it is called on the website.' },
  { name: 'Department', example: 'Sales', about: 'A new one is added when you save.' },
  { name: 'Designation', example: 'Sales Associate', about: '' },
  { name: 'Manager', example: 'EMP-00002', about: 'The employee number, or the full name if only one person has it.' },
  { name: 'Employment type', example: 'Full time', about: `${EMPLOYMENT_TYPES.map((type) => type.label).join(', ')}. Empty means full time.` },
  { name: 'Legal group', example: 'Worker', about: 'Manager, Supervisor, Worker or Mainly travelling.' },
  { name: 'Apprentice', example: 'No', about: 'Yes or No. Empty means no.' },
] as const;
export type ColumnName = (typeof COLUMNS)[number]['name'];

/** What can be said before the file is sent. */
export function importFileProblem(file: File): string {
  if (!file.name.toLowerCase().endsWith(FILE_KIND)) return 'Choose an Excel file that ends in .xlsx.';
  if (file.size > MOST_BYTES) return 'This file is larger than 2 MB. Split it into two.';
  return '';
}
