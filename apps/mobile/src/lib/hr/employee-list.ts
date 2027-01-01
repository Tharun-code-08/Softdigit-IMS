import { toCsv, type CsvColumn } from '@/lib/csv';
import { ID, type Asked } from '@/lib/hr/address';
import { dayPart } from '@/lib/hr/employee-form';
import { EMPLOYEE_STATUS, EMPLOYEE_STATUSES } from '@/lib/hr/employee-status';
import { formatDate } from '@/lib/hr/dates';
import { labelOf } from '@/lib/hr/job-text';
import { APP_ACCESS } from '@/lib/hr/login-text';
import type { StaffLogin } from '@/lib/hr/login-types';
import { personDetails, readPerson, type PersonFound } from '@/lib/hr/people';
import type { ShopRef } from '@/lib/hr/shop-types';
import type { StatusName } from '@/lib/hr/status-words';

/** The list of the staff: its filters, its rows and its file. The website's features/hr/employees/EmployeesPage. */

/** `rows`: the archive, or everybody. Without it only who is not in the archive. */
export const EMPLOYEE_RULES = { search: 'search', status: ['ACTIVE', 'ON_NOTICE', 'EXITED'], department: ID, shop: ID, rows: ['inactive', 'all'] } as const;
export type EmployeesAsked = Asked<typeof EMPLOYEE_RULES>;
export const ROWS = [{ value: '', label: 'Active rows' }, { value: 'inactive', label: 'Archived rows' }, { value: 'all', label: 'All rows' }];

export type EmployeeRow = PersonFound & { joiningDate: string | null };
/** Only what the list shows: the server sends the phone number and more with each person. */
export const readRow = (raw: unknown): EmployeeRow => ({ ...readPerson(raw), joiningDate: dayPart((raw as { joiningDate?: string | null }).joiningDate) || null });

export const employeesParams = ({ search, status, department, shop, rows }: EmployeesAsked) => ({ search, status, departmentId: department, shopId: shop, state: rows === 'all' ? undefined : rows ?? 'active' });

/** "On notice. Sales. Archived rows", or undefined while nothing is chosen. */
export function askedText({ status, department, shop, rows }: EmployeesAsked, { departments = [], shops = [] }: { departments?: readonly { id: string; name: string }[]; shops?: readonly ShopRef[] }): string | undefined {
  const nameIn = (list: readonly { id: string; name: string }[], id: string | undefined, unknown: string) => id && (list.find((one) => one.id === id)?.name ?? unknown);
  return [
    status && labelOf(EMPLOYEE_STATUSES, status), nameIn(departments, department, 'One department'), nameIn(shops, shop, 'One shop'), rows && labelOf(ROWS, rows),
  ].filter(Boolean).join('. ') || undefined;
}

/** "EMP-00012 · Cashier · Sales" and "Joined 3 Jan 2026" */
export const rowLines = (row: EmployeeRow): string[] => [personDetails(row), row.joiningDate ? `Joined ${formatDate(row.joiningDate)}` : 'Joining date not set'];
/** How the person stands, and how their login of the phone app does. `login`: undefined while it is not known. */
export function rowMarks({ status, isActive, payHidden }: EmployeeRow, login: Pick<StaffLogin, 'state' | 'phoneWaiting'> | undefined): StatusName[] {
  return [
    EMPLOYEE_STATUS[status ?? 'ACTIVE'],
    ...(isActive ? [] : ['archived' as const]),
    ...(payHidden ? ['pay-hidden' as const] : []),
    ...(login ? [APP_ACCESS[login.state]] : []),
    ...(login?.phoneWaiting ? ['new-phone' as const] : []),
  ];
}

/** How many people one request may name; the server's own limit. */
export const INVITE_LIMIT = 200;
/** Nobody who has left or is archived can be invited. */
export const mayBeInvited = ({ isActive, status }: EmployeeRow) => isActive && status !== 'EXITED';

const COLUMNS: CsvColumn<EmployeeRow>[] = [
  { header: 'Employee number', value: (e) => e.employeeCode },
  { header: 'Name', value: (e) => e.name },
  { header: 'Department', value: (e) => e.department },
  { header: 'Designation', value: (e) => e.designation },
  { header: 'Joining date', value: (e) => e.joiningDate },
  { header: 'Status', value: (e) => labelOf(EMPLOYEE_STATUSES, e.status ?? 'ACTIVE') },
  { header: 'Archived', value: (e) => (e.isActive ? 'No' : 'Yes') },
];
export const EXPORT_HEADERS = COLUMNS.map(({ header }) => header);
export const employeesFile = (rows: readonly EmployeeRow[]) => ({ name: 'employees.csv', content: toCsv(rows, COLUMNS) });

/**
 * What the server writes down before there is a file. Of a search only that there was one, as what was typed can be a name.
 * It has no name for a shop here, so a shop counts as that too: nobody takes the file for the whole list.
 */
export const employeesExported = ({ search, status, department, shop, rows }: EmployeesAsked, people: number) => ({
  path: '/employees/exported', body: { people, filters: { departmentId: department, status, state: rows ?? 'active', searched: Boolean(search || shop) } },
});
