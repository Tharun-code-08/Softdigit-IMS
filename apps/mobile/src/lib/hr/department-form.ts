import { describeError, refusalDetails } from '@/lib/errors';
import type { HrRequest } from '@/lib/hr/answer-request';
import type { Department } from '@/lib/hr/employee-types';

/** The departments of a company: what is typed, and what is sent. The website's features/hr/settings/DepartmentsPage. */

export const DEPARTMENTS_TEXT = {
  intro: 'A new name shows everywhere, also in old records. Nothing is deleted: what you no longer use goes to the archive.',
  noneInUse: 'No departments in use',
  none: 'No departments yet',
  addOne: 'Add one, then choose it on the staff record.',
  nobodyAdded: 'They are listed here once somebody adds one.',
};

/** `department`: the one that was opened, or after "Reload" the one of now. Null: a new one. */
export type DepartmentForm = { department: Department | null; name: string; code: string };
export const departmentFormOf = (department: Department | null): DepartmentForm => ({ department, name: department?.name ?? '', code: department?.code ?? '' });
export const departmentProblems = ({ name }: Pick<DepartmentForm, 'name'>): Record<string, string> => (name.trim() ? {} : { name: 'Give the department a name.' });

const pathOf = (id: string) => `/employees/departments/${encodeURIComponent(id)}`;
export function departmentRequest({ department, name, code }: DepartmentForm): HrRequest {
  const typed = { name: name.trim(), code: code.trim() };
  if (!department) return { path: '/employees/departments', body: { name: typed.name, ...(typed.code ? { code: typed.code } : {}) } };
  return { method: 'PATCH', path: pathOf(department.id), body: { name: typed.name, code: typed.code || null, version: department.version } };
}
export const archiveRequest = ({ id, version }: Pick<Department, 'id' | 'version'>, archived: boolean): HrRequest => ({ method: 'PATCH', path: pathOf(id), body: { archived, version } });

/** Adding a name that is taken does not say which field it is about, nor that the other one can be in the archive, where nobody sees it. */
export function aboutName(error: unknown): unknown {
  const { code, message, status } = describeError(error);
  if (code !== 'DUPLICATE_RECORD') return error;
  const words = refusalDetails(error).isArchived === true ? `${message} It is in the archive.` : message;
  return { response: { status, data: { error: { code, message: words, details: { field: 'name' } } } } };
}
