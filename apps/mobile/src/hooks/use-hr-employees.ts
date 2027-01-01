import { useQuery, type QueryKey } from '@tanstack/react-query';
import { api } from '@/api/client';
import { useHrFiles } from '@/hooks/use-hr-files';
import { usePagedList, type PagedList } from '@/hooks/use-paged-list';
import { unwrapData } from '@/lib/envelope';
import { employeesExported, employeesFile, employeesParams, readRow, type EmployeeRow, type EmployeesAsked } from '@/lib/hr/employee-list';
import type { Department, Employee } from '@/lib/hr/employee-types';
import { fetchEveryRow } from '@/lib/hr/fetch-file';
import { fileOf } from '@/lib/hr/file-kinds';
import { hrKeys } from '@/lib/hr/hr-keys';
import type { EmployeeJob } from '@/lib/hr/job-types';
import { isSwitchedOff } from '@/lib/hr/switched-off';

/** Staff records: the list, one of them, and its job. */

/** Older than this, a page is read again whenever it or the app comes to the front. */
const FRESH_FOR = 5_000;
const PAGE = 60;

/** What is read again after a change of a staff record, a job or a login: names, shops and days of the staff stand in nearly every list of HR. */
export const STAFF_CHANGED: readonly QueryKey[] = [hrKeys.all];

/** The name of a department stands on the staff records too. */
export const DEPARTMENTS_CHANGED: readonly QueryKey[] = [hrKeys.employees, hrKeys.histories];

const pathOf = (id: string) => `/employees/${encodeURIComponent(id)}`;

/** By name, page by page. */
export function useHrEmployees(asked: EmployeesAsked): PagedList<EmployeeRow> {
  return usePagedList<EmployeeRow>({
    queryKey: hrKeys.employeeList(asked),
    path: '/employees',
    params: employeesParams(asked),
    pageSize: PAGE,
    sizeParam: 'take',
    staleTime: FRESH_FOR,
    map: readRow,
    rowId: ({ id }) => id,
  });
}

/** Head counts of the whole company, counted by the server. */
export function useEmployeeSummary(enabled = true) {
  return useQuery({
    queryKey: hrKeys.employeeSummary,
    enabled,
    staleTime: FRESH_FOR,
    queryFn: async () => unwrapData<{ working: number; onNotice: number }>((await api.get('/employees/summary')).data),
  });
}

export const readDepartments = async () => unwrapData<Department[]>((await api.get('/employees/departments')).data).map(({ id, name, isActive, code, version, people }): Department => ({ id, name, isActive, code, version, people }));
/** Also those in the archive: somebody can still be in one. */
export function useDepartments(enabled = true) {
  return useQuery({ queryKey: hrKeys.departments, enabled, staleTime: 60_000, queryFn: readDepartments });
}

export const readEmployee = async (id: string) => unwrapData<Employee>((await api.get(pathOf(id))).data);

export function useHrEmployee(id: string) {
  return useQuery({ queryKey: hrKeys.employee(id), staleTime: FRESH_FOR, queryFn: () => readEmployee(id) });
}

/** The full record behind the form, always from the server: what was changed is found by comparing with it. */
export function useEmployeeForForm(id: string) {
  return useQuery({ queryKey: hrKeys.employeeForm(id), staleTime: Infinity, gcTime: 0, queryFn: () => readEmployee(id) });
}

/** Null while the company has no job histories. */
export async function readJob(id: string): Promise<EmployeeJob | null> {
  try {
    return unwrapData<EmployeeJob>((await api.get(`${pathOf(id)}/job`)).data);
  } catch (error) {
    if (isSwitchedOff(error)) return null;
    throw error;
  }
}
/** Needs `employee:write`. */
export function useEmployeeJob(id: string, enabled = true) {
  return useQuery({ queryKey: hrKeys.employeeJob(id), enabled, staleTime: FRESH_FOR, queryFn: () => readJob(id) });
}

const EXPORT = 'employees';
/** The list as a file, with everybody whom the search and the filters find. */
export function useEmployeesExport() {
  const { making, share } = useHrFiles();
  return {
    exporting: making === EXPORT,
    exportList: (asked: EmployeesAsked): Promise<void> =>
      share({
        id: EXPORT,
        needsPlan: true,
        failed: 'Could not export the list',
        make: async (mayGoOn) => {
          const rows = (await fetchEveryRow<unknown>('/employees', employeesParams(asked))).map(readRow);
          if (!mayGoOn()) return null;
          const { path, body } = employeesExported(asked, rows.length);
          try {
            await api.post(path, body);
          } catch (error) {
            // A company without the newer parts of HR has nothing to write it down in, and exports all the same.
            if (!isSwitchedOff(error)) throw error;
          }
          const { name, content } = employeesFile(rows);
          return fileOf(name, content);
        },
      }),
  };
}
