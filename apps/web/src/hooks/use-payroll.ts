import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { api } from '@/api/client';
import { apiData } from '@/lib/api-data';
import { addIn, draftRow, patchIn, removeIn, useOptimisticMutation } from '@/lib/optimistic';

export type SalaryComponent = {
  id: string;
  code: string;
  name: string;
  type: 'EARNING' | 'DEDUCTION';
  isStatutory: boolean;
  isActive: boolean;
};

export type StructureLine = {
  id: string;
  employeeId: string;
  componentId: string;
  amount: string;
  effectiveFrom: string;
  component: { id: string; code: string; name: string; type: 'EARNING' | 'DEDUCTION'; isStatutory: boolean };
};

export type PayslipLine = {
  id: string;
  payslipId?: string;
  componentId?: string | null;
  name: string;
  type: 'EARNING' | 'DEDUCTION';
  amount: string;
};

export type Payslip = {
  id: string;
  employeeId: string;
  gross: string;
  deductions: string;
  net: string;
  employee: { id: string; name: string; employeeCode: string };
  lines: PayslipLine[];
};

export type PayrollRun = {
  id: string;
  periodYear: number;
  periodMonth: number;
  status: 'DRAFT' | 'REVIEW' | 'APPROVED' | 'PAID';
  grossTotal?: string;
  deductionsTotal?: string;
  netTotal?: string;
  employeeCount?: number;
  paymentReference?: string | null;
  payslips?: Payslip[];
};

const MONTHS = ['January', 'February', 'March', 'April', 'May', 'June', 'July', 'August', 'September', 'October', 'November', 'December'];
export const MONTH_NAMES = MONTHS;

const keys = {
  components: ['payroll', 'components'] as const,
  structures: (employeeId: string) => ['payroll', 'structure', employeeId] as const,
  runs: ['payroll', 'runs'] as const,
  run: (id: string) => ['payroll', 'runs', id] as const,
};

// ── Components ───────────────────────────────────────────────────────────────────

export function useSalaryComponents() {
  return useQuery({
    queryKey: keys.components,
    queryFn: async () => {
      const res = await api.get('/payroll/components');
      return (res.data.data ?? []) as SalaryComponent[];
    },
  });
}

export function useCreateSalaryComponent() {
  const qc = useQueryClient();
  return useOptimisticMutation({
    mutationFn: async (payload: { code: string; name: string; type?: SalaryComponent['type']; isStatutory?: boolean }) => {
      const res = await api.post('/payroll/components', payload);
      return apiData(res) as SalaryComponent;
    },
    optimistic: (payload) => addIn(keys.components, draftRow({ type: 'EARNING', isStatutory: false, isActive: true, ...payload })),
    onSuccess: () => void qc.invalidateQueries({ queryKey: keys.components }),
  });
}

export function useUpdateSalaryComponent() {
  const qc = useQueryClient();
  return useOptimisticMutation({
    mutationFn: async ({ id, payload }: { id: string; payload: { name?: string; isStatutory?: boolean; isActive?: boolean } }) => {
      const res = await api.patch(`/payroll/components/${id}`, payload);
      return apiData(res) as SalaryComponent;
    },
    optimistic: ({ id, payload }) => patchIn(keys.components, id, payload),
    onSuccess: () => void qc.invalidateQueries({ queryKey: keys.components }),
  });
}

// ── Employee pay structures ──────────────────────────────────────────────────────

export function useEmployeeStructure(employeeId: string, enabled = true) {
  return useQuery({
    queryKey: keys.structures(employeeId),
    queryFn: async () => {
      const res = await api.get(`/payroll/employees/${employeeId}/structure`);
      return (res.data.data ?? []) as StructureLine[];
    },
    enabled: enabled && !!employeeId,
  });
}

export function useAddStructureLine(employeeId: string) {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: async (payload: { componentId: string; amount: number; effectiveFrom?: string }) => {
      const res = await api.post(`/payroll/employees/${employeeId}/structure`, payload);
      return apiData(res) as StructureLine;
    },
    onSuccess: () => void qc.invalidateQueries({ queryKey: keys.structures(employeeId) }),
  });
}

export function useRemoveStructureLine(employeeId: string) {
  const qc = useQueryClient();
  return useOptimisticMutation({
    mutationFn: async (lineId: string) => {
      const res = await api.delete(`/payroll/structure/${lineId}`);
      return apiData(res);
    },
    optimistic: (id) => removeIn(keys.structures(employeeId), id),
    onSuccess: () => void qc.invalidateQueries({ queryKey: keys.structures(employeeId) }),
  });
}

// ── Runs ─────────────────────────────────────────────────────────────────────────

export function usePayrollRuns() {
  return useQuery({
    queryKey: keys.runs,
    queryFn: async () => {
      const res = await api.get('/payroll/runs');
      return (res.data.data ?? []) as PayrollRun[];
    },
  });
}

export function usePayrollRun(id: string, enabled = true) {
  return useQuery({
    queryKey: keys.run(id),
    queryFn: async () => {
      const res = await api.get(`/payroll/runs/${id}`);
      return apiData(res) as PayrollRun;
    },
    enabled: enabled && !!id,
  });
}

function useRunInvalidate() {
  const qc = useQueryClient();
  return () => {
    void qc.invalidateQueries({ queryKey: keys.runs });
    void qc.invalidateQueries({ queryKey: ['payroll', 'runs'] });
    void qc.invalidateQueries({ queryKey: ['payroll'] });
  };
}

export function useCreatePayrollRun() {
  const invalidate = useRunInvalidate();
  return useMutation({
    mutationFn: async (payload: { periodYear: number; periodMonth: number }) => {
      const res = await api.post('/payroll/runs', payload);
      return apiData(res) as PayrollRun;
    },
    onSuccess: invalidate,
  });
}

export function useGeneratePayroll() {
  const invalidate = useRunInvalidate();
  return useMutation({
    mutationFn: async (runId: string) => {
      const res = await api.post(`/payroll/runs/${runId}/generate`);
      return apiData(res) as { created: number; skippedWithoutStructure: number; netTotal: string };
    },
    onSuccess: invalidate,
  });
}

export function useReviewPayrollRun() {
  const invalidate = useRunInvalidate();
  return useOptimisticMutation({
    mutationFn: async (runId: string) => {
      const res = await api.post(`/payroll/runs/${runId}/review`);
      return apiData(res) as PayrollRun;
    },
    optimistic: (id) => patchIn(keys.runs, id, { status: 'REVIEW' }),
    onSuccess: invalidate,
  });
}

export function useApprovePayrollRun() {
  const invalidate = useRunInvalidate();
  return useOptimisticMutation({
    mutationFn: async (runId: string) => {
      const res = await api.post(`/payroll/runs/${runId}/approve`);
      return apiData(res) as PayrollRun;
    },
    optimistic: (id) => patchIn(keys.runs, id, { status: 'APPROVED' }),
    onSuccess: invalidate,
  });
}

export function usePayPayrollRun() {
  const invalidate = useRunInvalidate();
  return useMutation({
    mutationFn: async ({ runId, paymentReference }: { runId: string; paymentReference: string }) => {
      const res = await api.post(`/payroll/runs/${runId}/pay`, { paymentReference });
      return apiData(res) as PayrollRun;
    },
    onSuccess: invalidate,
  });
}

export function useAddPayslipLine(runId: string) {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: async ({ payslipId, payload }: { payslipId: string; payload: { name?: string; type?: PayslipLine['type']; amount: number } }) => {
      const res = await api.post(`/payroll/payslips/${payslipId}/lines`, payload);
      return apiData(res) as PayslipLine;
    },
    onSuccess: () => void qc.invalidateQueries({ queryKey: keys.run(runId) }),
  });
}
