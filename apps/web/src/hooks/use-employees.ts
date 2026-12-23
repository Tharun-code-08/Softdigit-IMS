import { useInfiniteQuery, useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { api } from '@/api/client';
import { apiData } from '@/lib/api-data';
import { addIn, draftRow, patchIn, useOptimisticMutation } from '@/lib/optimistic';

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
  address?: string | null;
  emergencyContact?: string | null;
  idProofType?: string | null;
  idProofNumber?: string | null;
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
  user?: { id: string; name: string; email: string } | null;
  payType?: 'MONTHLY' | 'HOURLY';
  basicSalary?: string | null;
  bankAccountName?: string | null;
  /** Returned masked: the last four characters only. */
  bankAccountNumber?: string | null;
  bankIfsc?: string | null;
  upiId?: string | null;
  notes?: string | null;
  isActive: boolean;
};

export type Department = { id: string; name: string; isActive: boolean };

const keys = {
  all: ['employees'] as const,
  list: (search?: string) => [...keys.all, 'list', search ?? ''] as const,
  detail: (id: string) => [...keys.all, 'detail', id] as const,
  departments: ['employees', 'departments'] as const,
};

export type EmployeeFilters = {
  search?: string;
  departmentId?: string;
  status?: Employee['status'];
  shopId?: string;
  state?: 'all' | 'active' | 'inactive';
};

export function useEmployees(filters: EmployeeFilters = {}) {
  const params = {
    search: filters.search || undefined,
    departmentId: filters.departmentId || undefined,
    status: filters.status || undefined,
    shopId: filters.shopId || undefined,
    state: filters.state && filters.state !== 'all' ? filters.state : undefined,
    take: 60,
  };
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
    meta: lastMeta ?? { hasMore: false, nextCursor: null },
    isLoading: infinite.isLoading,
    isFetching: infinite.isFetching,
    fetchNextPage: infinite.fetchNextPage,
    hasNextPage: infinite.hasNextPage,
    isFetchingNextPage: infinite.isFetchingNextPage,
  };
}

export function useEmployee(id: string, enabled = true) {
  return useQuery({
    queryKey: keys.detail(id),
    queryFn: async () => {
      const res = await api.get(`/employees/${id}`);
      return apiData(res) as Employee;
    },
    enabled: enabled && !!id,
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

export type EmployeePayload = Partial<Employee> & {
  dateOfBirth?: string | null;
  joiningDate?: string | null;
  exitDate?: string | null;
  basicSalary?: number | null;
};

interface EmployeeMutation { id?: string }

function useInvalidate() {
  const qc = useQueryClient();
  return () => {
    void qc.invalidateQueries({ queryKey: keys.all });
  };
}

export function useCreateEmployee() {
  const invalidate = useInvalidate();
  return useMutation({
    mutationFn: async (payload: EmployeePayload) => {
      const res = await api.post('/employees', payload);
      return res.data.data as Employee;
    },
    onSuccess: invalidate,
  });
}

export function useUpdateEmployee() {
  const invalidate = useInvalidate();
  return useOptimisticMutation({
    mutationFn: async ({ id, payload }: EmployeeMutation & { payload: EmployeePayload }) => {
      const res = await api.patch(`/employees/${id}`, payload);
      return res.data.data as Employee;
    },
    optimistic: ({ id, payload }) => (id ? patchIn(keys.all, id, payload) : []),
    onSuccess: invalidate,
  });
}

/** The departments page: its own small CRUD until HR grows its own screens. */
export function useCreateDepartment() {
  const qc = useQueryClient();
  return useOptimisticMutation({
    mutationFn: async (payload: { name: string }) => {
      const res = await api.post('/employees/departments', payload);
      return res.data.data as Department;
    },
    optimistic: ({ name }) => addIn(keys.departments, draftRow({ name, isActive: true }), 'end', true),
    onSuccess: () => void qc.invalidateQueries({ queryKey: keys.departments }),
  });
}
