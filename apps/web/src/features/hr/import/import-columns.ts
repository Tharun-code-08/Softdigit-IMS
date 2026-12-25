export const MOST_PEOPLE = 500;
const MOST_BYTES = 2 * 1024 * 1024;
export const FILE_KIND = '.xlsx';

/** What can be said before the file is sent. The server knows the columns and checks the rest. */
export function importFileProblem(file: File): string {
  if (!file.name.toLowerCase().endsWith(FILE_KIND)) return 'Choose an Excel file that ends in .xlsx.';
  if (file.size > MOST_BYTES) return 'This file is larger than 2 MB. Split it into two.';
  return '';
}
