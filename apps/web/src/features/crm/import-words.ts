import { toCsv, type CsvColumn } from '@/lib/csv';
import type { ColumnMap, ImportCheck, ImportChoices, ImportKind, ImportRow } from './types';

/** One of them, and many, for each kind of list. */
export const KINDS: Record<ImportKind, { one: string; many: string; says: string }> = {
  leads: { one: 'lead', many: 'leads', says: 'Leads: enquiries' },
  people: { one: 'person', many: 'people', says: 'People, without an enquiry' },
  companies: { one: 'company', many: 'companies', says: 'Companies' },
  deals: { one: 'deal', many: 'deals', says: 'Deals, each with its lead' },
};
/** Whether the rows become leads: only those have a source and go out by the shop's rule. */
export const areEnquiries = (what: ImportKind) => what === 'leads' || what === 'deals';

/** Where a column of a list of leads can go, when the server does not say. The keys are the API's (imports/import-rows.ts). */
export const TARGETS: { value: string; label: string }[] = [
  { value: 'name', label: 'Name' },
  { value: 'phone', label: 'Phone' },
  { value: 'email', label: 'Email' },
  { value: 'organisation', label: 'Company' },
  { value: 'gstin', label: 'GSTIN' },
  { value: 'city', label: 'City' },
  { value: 'need', label: 'What they need' },
  { value: 'productGroup', label: 'Product group' },
  { value: 'quantity', label: 'Quantity' },
  { value: 'budget', label: 'Budget' },
];

/** Sends a column somewhere else. A place takes one column, so the one that had it is left out. */
export const moveColumn = (columns: ColumnMap, at: number, target: string | null): ColumnMap =>
  columns.map((now, i) => (i === at ? target : target !== null && now === target ? null : now));

export function columnsProblem(columns: ColumnMap, what: ImportKind = 'leads'): string | null {
  if (!columns.includes('name') && !columns.includes('organisation')) return 'Choose the column with the name';
  if (what !== 'companies' && !columns.includes('phone') && !columns.includes('email')) return 'Choose the column with the phone number or the email';
  return null;
}

export const willBeAdded = (check: ImportCheck, known: ImportChoices['known']) => check.fresh + (known === 'add' ? check.known : 0);

/** The rows to repair, under headings the import recognises, with what is wrong at the end. */
const REPAIR: CsvColumn<ImportRow>[] = [
  { header: 'Name', value: (row) => row.name },
  { header: 'Phone', value: (row) => row.phone },
  { header: 'Email', value: (row) => row.email },
  { header: 'Company', value: (row) => row.organisation },
  { header: 'GSTIN', value: (row) => row.gstin },
  { header: 'City', value: (row) => row.city },
  { header: 'Needs', value: (row) => row.need },
  { header: 'Product group', value: (row) => row.productGroup },
  { header: 'Quantity', value: (row) => row.quantity },
  { header: 'Budget', value: (row) => row.budget },
  { header: 'Row in your file', value: (row) => row.row },
  { header: 'Problem', value: (row) => row.problem },
];
export const repairCsv = (rows: ImportRow[]) => toCsv(rows, REPAIR);
