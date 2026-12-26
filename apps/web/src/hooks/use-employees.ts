import { useInfiniteQuery, useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { api } from '@/api/client';
import { apiData } from '@/lib/api-data';
import { patchIn, useOptimisticMutation } from '@/lib/optimistic';
import { refusalCode } from './use-hr-settings';

/** An employee of the company: HR master data, not a login (a login may be linked). */
export type Employee = {
  id: string;
  companyId?: string;
  employeeCode: string;
  name: string;
  email?: string | null;
  phone?: string | null;
  dateOfBirth?: string | null;
  gender?: string | null;
  /** The two go together. Missing from an older server, like the numbers below and the version. */
  fatherOrHusbandName?: string | null;
  fatherOrHusband?: 'FATHER' | 'HUSBAND' | null;
  address?: string | null;
  emergencyContact?: string | null;
  /** Masked, like the bank account. */
  panNumber?: string | null;
  uanNumber?: string | null;
  esiNumber?: string | null;
  /** Never more than these four digits, so they are shown as they are. */
  aadhaarLast4?: string | null;
  /** Another ID, such as a passport. */
  idProofType?: string | null;
  idProofNumber?: string | null;
  /** The other ID is a whole Aadhaar number from before they were refused. */
  hasFullAadhaar?: boolean;
  departmentId?: string | null;
  department?: { id: string; name: string } | null;
  designation?: string | null;
  employmentType?: 'FULL_TIME' | 'PART_TIME' | 'CONTRACT' | 'INTERN';
  joiningDate?: string | null;
  exitDate?: string | null;
  status?: 'ACTIVE' | 'ON_NOTICE' | 'EXITED';
  reportsToId?: string | null;
  reportsTo?: { id: string; name: string; employeeCode: string } | null;
  shopId?: string | null;
  shop?: { id: string; shopName: string } | null;
  /** The linked login, when HR linked one; never required. */
  userId?: string | null;
  /** The email is null for a login of the phone app, which has none. */
  user?: { id: string; name: string; email: string | null } | null;
  payType?: 'MONTHLY' | 'HOURLY';
  basicSalary?: string | null;
  bankAccountName?: string | null;
  /** Masked: only the last characters. Missing, like the other pay and bank fields, without the right to see it. */
  bankAccountNumber?: string | null;
  bankIfsc?: string | null;
  upiId?: string | null;
  notes?: string | null;
  isActive: boolean;
  /** Goes up with every change of the record. A form sends the one it was opened with. */
  version?: number;
  /** Only the Owner sees the pay, bank details and ID numbers, and changes the number and the login. Missing for people who see no pay. */
  payHidden?: boolean;
};

/** The numbers that are saved encrypted and shown masked. */
export const HIDDEN_NUMBERS = ['bankAccountNumber', 'panNumber', 'uanNumber', 'esiNumber', 'idProofNumber'] as const satisfies readonly (keyof Employee)[];
export type HiddenNumberField = (typeof HIDDEN_NUMBERS)[number];

/** What a picker or a link needs to name an employee. */
export type EmployeeRef = Pick<Employee, 'id' | 'name' | 'employeeCode'>;

/** A saved employee, with the other people of the same name. Two may share a name; HR is only told. */
export type SavedEmployee = Employee & {
  sameNameAs?: (EmployeeRef & { isActive: boolean })[];
  /** Everything else is saved, and the bank details wait for the Owner. */
  bankWaits?: boolean;
};

/** The last three are missing from an older server. `people` work here today and have it. */
export type Department = { id: string; name: string; isActive: boolean; code?: string | null; version?: number; people?: number };

const keys = {
  all: ['employees'] as const,
  list: (search?: string) => [...keys.all, 'list', search ?? ''] as const,
  detail: (id: string) => [...keys.all, 'detail', id] as const,
  // Outside `all`, so saving something else never reloads a form that is being typed in.
  edit: (id: string) => ['employee-edit', id] as const,
  picker: (search: string, state: string) => [...keys.all, 'picker', search, state] as const,
  departments: ['employees', 'departments'] as const,
  shops: ['employees', 'shops'] as const,
};

/** Head counts of the whole company, counted by the server. */
export function useEmployeeSummary() {
  return useQuery({
    queryKey: [...keys.all, 'summary'],
    queryFn: async () => apiData(await api.get('/employees/summary')) as { working: number; onNotice: number },
  });
}

export type EmployeeFilters = {
  search?: string;
  departmentId?: string;
  status?: Employee['status'];
  shopId?: string;
  state?: 'all' | 'active' | 'inactive';
};

const listParams = (filters: EmployeeFilters) => ({
  search: filters.search || undefined,
  departmentId: filters.departmentId || undefined,
  status: filters.status || undefined,
  shopId: filters.shopId || undefined,
  state: filters.state && filters.state !== 'all' ? filters.state : undefined,
  take: 60,
});

/** Everybody the filters find, page by page, for an export. */
export async function fetchAllEmployees(filters: EmployeeFilters): Promise<Employee[]> {
  const everybody: Employee[] = [];
  let cursor: string | undefined;
  do {
    const res = await api.get('/employees', { params: { ...listParams(filters), cursor } });
    everybody.push(...((res.data.data ?? []) as Employee[]));
    cursor = (res.data.meta as { nextCursor?: string | null } | undefined)?.nextCursor ?? undefined;
  } while (cursor);
  return everybody;
}

/** Keeps in the audit log that somebody takes the list with them. Of a search only that there was one. */
export async function tellExported(people: number, { search, departmentId, status, state }: EmployeeFilters): Promise<void> {
  try {
    await api.post('/employees/exported', { people, filters: { departmentId, status, state, searched: !!search } });
  } catch (error: unknown) {
    // A company without it exports as before, and so does a page that is newer than the server.
    if (refusalCode(error) !== 'NOT_SWITCHED_ON' && refusalCode(error) !== 'NOT_FOUND') throw error;
  }
}

export function useEmployees(filters: EmployeeFilters = {}) {
  const params = listParams(filters);
  const infinite = useInfiniteQuery({
    queryKey: [...keys.list(filters.search), params],
    queryFn: async ({ pageParam }) => {
      const res = await api.get('/employees', {
        params: { ...params, cursor: pageParam || undefined },
      });
      return {
        data: (res.data.data ?? []) as Employee[],
        meta: (res.data.meta ?? {}) as { nextCursor?: string | null; hasMore?: boolean },
      };
    },
    initialPageParam: undefined as string | undefined,
    getNextPageParam: (last) => last.meta?.nextCursor ?? undefined,
  });

  const data = infinite.data?.pages.flatMap((p) => p.data) ?? [];
  const lastMeta = infinite.data?.pages[infinite.data.pages.length - 1]?.meta;
  return {
    data,
    // Only a first load that failed: a failed "load more" keeps the rows already on screen.
    isError: infinite.isLoadingError,
    error: infinite.error,
    refetch: infinite.refetch,
    isFetchNextPageError: infinite.isFetchNextPageError,
    meta: lastMeta ?? { hasMore: false, nextCursor: null },
    isLoading: infinite.isLoading,
    isFetching: infinite.isFetching,
    fetchNextPage: infinite.fetchNextPage,
    hasNextPage: infinite.hasNextPage,
    isFetchingNextPage: infinite.isFetchingNextPage,
  };
}

/** Loading failed only when there is nothing to show: a failed refresh must not close a form that is open on the page. */
export function useEmployee(id: string, enabled = true) {
  const query = useQuery({
    queryKey: keys.detail(id),
    queryFn: async () => {
      const res = await api.get(`/employees/${id}`);
      return apiData(res) as Employee;
    },
    enabled: enabled && !!id,
  });
  return { ...query, isError: query.isLoadingError };
}

/**
 * The full record behind the edit form, always read from the server: the form is compared with it to find what
 * changed, so it is never taken from the cache and never replaced while someone types.
 */
export function useEmployeeForEdit(id: string) {
  return useQuery({
    queryKey: keys.edit(id),
    queryFn: async () => {
      const res = await api.get(`/employees/${id}`);
      return apiData(res) as Employee;
    },
    gcTime: 0,
    staleTime: 0,
    refetchOnWindowFocus: false,
    refetchOnReconnect: false,
  });
}

/** How many matches a picker shows; typing more narrows them. */
export const EMPLOYEE_PICKER_SIZE = 20;

/** One page of employees matching a search on the server, for a picker. */
export function useEmployeeSearch({ search, state, enabled }: { search: string; state: 'all' | 'active'; enabled: boolean }) {
  return useQuery({
    queryKey: keys.picker(search, state),
    queryFn: async () => {
      const res = await api.get('/employees', {
        params: { search: search || undefined, state: state === 'all' ? undefined : state, take: EMPLOYEE_PICKER_SIZE },
      });
      return {
        items: (res.data.data ?? []) as Employee[],
        hasMore: Boolean((res.data.meta as { hasMore?: boolean } | undefined)?.hasMore),
      };
    },
    enabled,
  });
}

/** The company's departments, for the form's select and the list's filter. */
export function useEmployeeDepartments() {
  return useQuery({
    queryKey: keys.departments,
    queryFn: async () => {
      const res = await api.get('/employees/departments');
      return (res.data.data ?? []) as Department[];
    },
    staleTime: 60_000,
  });
}

/** The active shops by name, for the staff form. The full shop list of the site is closed to people who work only for HR. */
export function useEmployeeShops() {
  return useQuery({
    queryKey: keys.shops,
    queryFn: async () => apiData(await api.get('/employees/shops')) as { id: string; shopNumber: string; shopName: string }[],
    staleTime: 60_000,
  });
}

export type EmployeePayload = Partial<Employee> & {
  dateOfBirth?: string | null;
  joiningDate?: string | null;
  exitDate?: string | null;
  basicSalary?: number | null;
};

interface EmployeeMutation { id?: string }

/** A typed number stays out of the query cache. The page shows it masked as soon as the server has answered. */
const withoutNumbers = (payload: EmployeePayload): EmployeePayload =>
  Object.fromEntries(Object.entries(payload).filter(([field]) => !(HIDDEN_NUMBERS as readonly string[]).includes(field)));

function useInvalidate() {
  const qc = useQueryClient();
  return () => {
    void qc.invalidateQueries({ queryKey: keys.all });
    // Joining and last days, pay basis and names all show in payroll.
    void qc.invalidateQueries({ queryKey: ['payroll'] });
    // The roster shows joining and last days, names and shops too.
    void qc.invalidateQueries({ queryKey: ['roster'] });
    void qc.invalidateQueries({ queryKey: ['attendance'] });
    // The birth date and the shop decide how somebody may check in.
    void qc.invalidateQueries({ queryKey: ['check-in-rules'] });
    // Joining and last days and the kind of job decide who has which leave.
    void qc.invalidateQueries({ queryKey: ['hr-leave'] });
    // The number decides about the login, and every change is a line in the history.
    void qc.invalidateQueries({ queryKey: ['staff-logins'] });
    void qc.invalidateQueries({ queryKey: ['hr-history'] });
  };
}

export function useCreateEmployee() {
  const invalidate = useInvalidate();
  return useMutation({
    mutationFn: async (payload: EmployeePayload) => {
      const res = await api.post('/employees', payload);
      return res.data.data as SavedEmployee;
    },
    onSuccess: invalidate,
  });
}

export function useUpdateEmployee() {
  const invalidate = useInvalidate();
  return useOptimisticMutation({
    mutationFn: async ({ id, payload }: EmployeeMutation & { payload: EmployeePayload }) => {
      const res = await api.patch(`/employees/${id}`, payload);
      return res.data.data as SavedEmployee;
    },
    optimistic: ({ id, payload }) => (id ? patchIn(keys.all, id, withoutNumbers(payload)) : []),
    onSuccess: invalidate,
  });
}

/** `period` is a month like "2026-12". */
export type HidePayResult = {
  payHidden: boolean;
  /** The drafts the person was taken out of; `manualLines` counts the typed lines that went with the payslip. */
  removedFromDrafts: { runId: string; period: string; manualLines: number }[];
  invitationCancelled: boolean;
};

/** Whether an entry in the books holds the pay of somebody. An older server cannot say it, and has none. */
export function usePayInBooks(employeeId: string, enabled: boolean) {
  return useQuery({
    queryKey: ['employees', employeeId, 'pay-in-books'],
    queryFn: async () => (apiData(await api.get(`/employees/${employeeId}/pay-hidden`)) as { inBooks: boolean }).inBooks,
    enabled, retry: false,
  });
}

/** Hides somebody's pay from everybody but the Owner, or shows it again. */
export function useSetPayHidden(employeeId: string) {
  const invalidate = useInvalidate();
  return useMutation({
    mutationFn: async (change: { hidden: boolean; reason?: string }) => apiData(await api.put(`/employees/${employeeId}/pay-hidden`, change)) as HidePayResult,
    onSettled: invalidate,
  });
}

/** One full number, on request only: the server logs each time. It is never kept in the query cache. */
export async function revealEmployeeNumber(id: string, field: HiddenNumberField): Promise<string> {
  const res = await api.post(`/employees/${id}/reveal`, { field });
  return (apiData(res) as { value: string }).value;
}

/** Of a whole Aadhaar number that was saved as another ID, keeps only the last four digits. It cannot be undone. */
export function useKeepLastFour(employeeId: string) {
  const invalidate = useInvalidate();
  return useMutation({ mutationFn: async () => { await api.post(`/employees/${employeeId}/aadhaar/keep-last-four`); }, onSettled: invalidate });
}

/** Adds a department, or changes the one with this id. The version is the one the page has seen. */
export function useSaveDepartment() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: async ({ id, version, ...change }: { id?: string; version?: number; name?: string; code?: string | null; archived?: boolean }) => {
      if (id) await api.patch(`/employees/departments/${id}`, { ...change, version });
      else await api.post('/employees/departments', { name: change.name, code: change.code ?? undefined });
    },
    // Also after a refusal: somebody else may have changed it. The name stands on the staff records too.
    onSettled: () => {
      void qc.invalidateQueries({ queryKey: keys.all });
      void qc.invalidateQueries({ queryKey: ['hr-history'] });
    },
  });
}
