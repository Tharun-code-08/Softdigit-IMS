import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { api } from '@/api/client';
import { apiData } from '@/lib/api-data';
import { addIn, draftRow, useOptimisticMutation } from '@/lib/optimistic';
import type { Waits } from './use-pay-changes';
import type { PayslipRelease } from './use-payslips';

/** What a pay part is, for the new payroll. */
export type SalaryPartKind =
  | 'BASIC' | 'DEARNESS' | 'HOUSE_RENT' | 'TRAVEL' | 'COMMISSION' | 'BONUS' | 'SPECIAL' | 'OTHER' | 'BILL_REFUND'
  | 'DAMAGE' | 'HOUSING' | 'AMENITY' | 'WELFARE_LOAN' | 'COOPERATIVE' | 'UNION' | 'OLD_STATUTORY';
export type SalaryPartCalc = 'FIXED' | 'PERCENT';
/** How an earning counts for PF and ESI. */
export type SalaryWageGroup = 'FULL' | 'ALLOWANCE' | 'NEVER';

export type SalaryComponent = {
  id: string;
  code: string;
  name: string;
  type: 'EARNING' | 'DEDUCTION';
  isStatutory: boolean;
  isActive: boolean;
  /** Null: nobody has set it yet. An older server leaves both out. */
  kind?: SalaryPartKind | null;
  wageGroup?: SalaryWageGroup | null;
  /** How it is typed for people from now on: an amount, or a percentage of another earning. */
  calc?: SalaryPartCalc;
  percentOfId?: string | null;
  /** False: paid in full in a month with unpaid days. Always true for a deduction, which no day changes. */
  reducedForUnpaid?: boolean;
  /** Whether it counts for professional tax, and whether it is taxable pay. Null for a deduction and without a kind; an older server leaves both out. */
  countsForPt?: boolean | null;
  taxable?: boolean | null;
  /** Changes of pay wait and people have it: only the Owner can change its kind, how it is typed and how unpaid days count. */
  onlyOwner?: boolean;
};

export type StructureLine = {
  id: string;
  employeeId: string;
  componentId: string;
  /** With PERCENT `amount` is a percentage. An older server leaves it out. */
  unit?: 'AMOUNT' | 'PERCENT';
  amount: string;
  effectiveFrom: string;
  /** Last day it is paid; null while it has no end. */
  effectiveTo: string | null;
  /** What the amount is for. It stays as it was typed when the person's pay basis changes. */
  payType: 'MONTHLY' | 'HOURLY';
  /** ENDED: the last line of a component that is no longer paid. */
  state: 'CURRENT' | 'UPCOMING' | 'ENDED';
  component: { id: string; code: string; name: string; type: 'EARNING' | 'DEDUCTION'; isStatutory: boolean; percentOf?: { name: string } | null };
};

export type PayslipLine = {
  id: string;
  payslipId?: string;
  componentId?: string | null;
  name: string;
  type: 'EARNING' | 'DEDUCTION';
  amount: string;
  /** Typed by a person: kept when the payslips are built again, and the only kind that can be removed. */
  isManual: boolean;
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

/** Someone employed in the month who gets no payslip, and why. */
export type NotCalculated = {
  employeeId: string;
  name: string;
  employeeCode: string;
  reason: 'NO_PAY_LINES' | 'HOURLY' | 'LEFT_WITHOUT_LAST_DAY' | 'LAST_DAY_IN_PAST';
};

/** Someone in the run whose earnings leave some of their employed days of the month without pay. */
export type PayGap = { employeeId: string; name: string; employeeCode: string; unpaidDays: number };

export type GenerateResult = {
  created: number;
  /** People whose payslip was taken out of the run; `manualLines` counts the typed lines that went with it. */
  removed: { employeeId: string; name: string; employeeCode: string; manualLines: number }[];
  notCalculated: NotCalculated[];
  payGaps: PayGap[];
  ownerOnlyCount?: number;
  grossTotal: string;
  deductionsTotal: string;
  netTotal: string;
  employeeCount: number;
};

export type PayrollRun = {
  id: string;
  /** Left out by the list of runs and by an older server. The other payroll has FullRun. */
  method?: 'SIMPLE';
  periodYear: number;
  periodMonth: number;
  status: 'DRAFT' | 'REVIEW' | 'APPROVED' | 'PAID';
  grossTotal?: string;
  deductionsTotal?: string;
  netTotal?: string;
  employeeCount?: number;
  paymentReference?: string | null;
  /** The day the money left the bank (YYYY-MM-DD). */
  paymentDate?: string | null;
  returnReason?: string | null;
  returnedAt?: string | null;
  /** Live in a draft; from review on, the list as it was when the run was sent. */
  notCalculated?: NotCalculated[] | null;
  payGaps?: PayGap[];
  /** People of this month whose pay only the Owner sees, and who are not in the payslips. */
  ownerOnlyCount?: number;
  /** Building now would give other payslips. Only ever true in a draft or a run in review. */
  outOfDate?: boolean;
  payslips?: Payslip[];
  /** When it was sent for review. Approving names it, so that another review is never approved by mistake. */
  reviewedAt?: string | null;
  /** What this person may do with the run now. An older server leaves it out. */
  actions?: RunAction[];
};
export type RunAction = 'generate' | 'review' | 'approve' | 'return' | 'pay' | 'release';

type AmountOfDays = { from: string; to: string; amount: string };
/** The numbers that a line of the new payroll was worked out with, as they were then. Days are included on both sides. */
export type LineDetail =
  | { of: 'MONTH'; amounts: AmountOfDays[]; monthDays: number; employed: { from: string; to: string }; unpaidDays: string; reduced: boolean }
  /** `rate`: the average an hour, for the hours and for the free days. `freeDayHours`: so many hours a free day counts. */
  | { of: 'HOURS'; amounts: AmountOfDays[]; employed: { from: string; to: string }; hours: string; freeDays: string; freeDayHours: number; rate: string }
  /** `pay`: the earnings per month. `rate`: those per hour. Extra time is paid at twice the two together. */
  | { of: 'EXTRA'; pay: string; rate: string; hours: string; extraHours: string }
  | { of: 'HOLIDAY'; dayPay: string; days: string }
  /** CEILING: only so much of the wages counts. FULL_PAY: the employee pays on more than that. */
  | { of: 'PF'; percent: number; wages: string; on: 'WAGES' | 'CEILING' | 'FULL_PAY' }
  | { of: 'ESI'; percent: number; wages: string }
  /** `income`: of half of the tax year before; null: not known. `taken`: before this month. Whole rupees but for `taken`. */
  | { of: 'PROFESSIONAL_TAX'; halfYear: string; place: { id: string; name: string }; income: number | null; amount: number; taken: string; chosen: boolean }
  /** The share of the employee for an earlier month, and what the company pays for it. */
  | { of: 'PF_MISSED'; month: string; wages: string; employee: string; pension: string; employer: string; insurance: string; paidBy: PfMissedPayer; consent: string | null }
  /** A deduction that did not fit whole into so many percent of the pay. */
  | { of: 'CUT'; asked: string; left: string; percent: number }
  /** What an earlier month left over: so much was open, and so much still is. */
  | { of: 'OWED'; month: string; open: string; left: string };
/** Who pays the share of the employee of PF that was missed. */
export type PfMissedPayer = 'COMPANY' | 'EMPLOYEE';

export type FullPayslipLine = PayslipLine & {
  isManual: false;
  kind: Exclude<SalaryPartKind, 'OLD_STATUTORY'> | 'EXTRA_TIME' | 'HOLIDAY_WORK' | 'ARREARS_BY_HAND' | 'PF' | 'ESI' | 'INCOME_TAX' | 'COURT_ORDER' | 'PF_MISSED' | 'PROFESSIONAL_TAX' | 'WELFARE_FUND';
  /** From the pay, by a rule, typed for the month, or left over from an earlier one. */
  source: 'PAY' | 'RULE' | 'INPUT' | 'OWED';
  /** How an earning counted for PF and ESI. Null for a deduction; without PF and ESI the server leaves it out. */
  wageGroup?: SalaryWageGroup | null;
  /** Why it was typed. */
  reason: string | null;
  /** Null for a deduction of the pay that was taken whole, and for most of what was typed. */
  detail: LineDetail | null;
};
/** Somebody without a payslip: why, in a sentence, and the page where it is put right. */
export type OpenPerson = { employeeId: string; name: string; employeeCode: string; reason: string; text: string; link: string };
/** What the company pays on top of the pay. `missedPf`: for earlier months, with the share of the employee when the company pays it. */
export type CompanyPart = { pf: string; pension: string; insurance: string; esi: string; /** An older server leaves it out. */ welfareFund?: string; missedPf: string; total: string };
/** What counts for PF and ESI: `above` is the part of the allowances above `percent` of both. */
export type CountedWages = { full: string; allowance: string; percent: number; above: string; counted: string };
/** Something to look at on a payslip that can be calculated. */
export type PayslipNote = { code: 'NEGATIVE_NET' | 'OVER_HALF' | 'COVER_CHANGED' | 'INCOME_TAX_LIKELY' | 'NO_PAN' | 'PT_MOVED' | 'PT_OVER_LIMIT'; text: string; link: string };
export type FullPayslip = Omit<Payslip, 'lines'> & {
  lines: FullPayslipLine[];
  /** Both null or left out for a draft that was calculated before there were PF and ESI. */
  employer?: CompanyPart | null;
  wages?: CountedWages | null;
  /** Of now, and only in a draft. */
  notes?: PayslipNote[];
  /** How it was given out, once the run is approved. An older server leaves it out. */
  release?: PayslipRelease;
};
/** A run of the new payroll. */
export type FullRun = Omit<PayrollRun, 'method' | 'notCalculated' | 'payslips'> & {
  method: 'FULL';
  notCalculated: OpenPerson[];
  payslips: FullPayslip[];
  /** All payslips together. `pfAdmin` null: the run holds pay that is hidden from this person, and `total` is without the charge. */
  employer?: (CompanyPart & { pfAdmin: string | null }) | null;
};

const MONTHS = ['January', 'February', 'March', 'April', 'May', 'June', 'July', 'August', 'September', 'October', 'November', 'December'];
export const MONTH_NAMES = MONTHS;

const keys = {
  all: ['payroll'] as const,
  components: ['payroll', 'components'] as const,
  structures: (employeeId: string) => ['payroll', 'structure', employeeId] as const,
  runs: ['payroll', 'runs'] as const,
  run: (id: string) => ['payroll', 'runs', id] as const,
};

/** Pay lines, components and runs all feed each other (a run names the people without pay), so a change reloads them all. */
function usePayrollInvalidate() {
  const qc = useQueryClient();
  return () => {
    void qc.invalidateQueries({ queryKey: keys.all });
    void qc.invalidateQueries({ queryKey: ['hr-history'] });
  };
}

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
  const invalidate = usePayrollInvalidate();
  return useOptimisticMutation({
    mutationFn: async (payload: { code: string; name: string; type?: SalaryComponent['type']; isStatutory?: boolean; kind?: SalaryPartKind; calc?: SalaryPartCalc; percentOfId?: string; reducedForUnpaid?: boolean; countsForPt?: boolean; taxable?: boolean }) => {
      const res = await api.post('/payroll/components', payload);
      return apiData(res) as SalaryComponent;
    },
    optimistic: (payload) => addIn(keys.components, draftRow({ type: 'EARNING', isStatutory: false, isActive: true, ...payload })),
    onSuccess: invalidate,
  });
}

export function useUpdateSalaryComponent() {
  const invalidate = usePayrollInvalidate();
  return useMutation({
    mutationFn: async ({ id, payload }: { id: string; payload: { name?: string; kind?: SalaryPartKind; wageGroup?: SalaryWageGroup; calc?: SalaryPartCalc; percentOfId?: string; reducedForUnpaid?: boolean; countsForPt?: boolean; taxable?: boolean; isStatutory?: boolean; isActive?: boolean; lastDay?: string; confirmLaterLines?: true } }) => {
      const res = await api.patch(`/payroll/components/${id}`, payload);
      return apiData(res) as SalaryComponent;
    },
    onSettled: invalidate,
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

/** After a refusal too: the pay may have been hidden meanwhile, which the record of the person says. */
function usePayLinesInvalidate() {
  const qc = useQueryClient();
  const invalidate = usePayrollInvalidate();
  return () => {
    invalidate();
    void qc.invalidateQueries({ queryKey: ['employees'] });
  };
}

export function useAddStructureLine(employeeId: string) {
  const invalidate = usePayLinesInvalidate();
  return useMutation({
    /** `unit` and `reason` go with the new payroll, which wants a reason for every change. Without it the server refuses them. */
    mutationFn: async (payload: { componentId: string; amount: number; effectiveFrom: string; unit?: StructureLine['unit']; reason?: string }) => {
      const res = await api.post(`/payroll/employees/${employeeId}/structure`, payload);
      return apiData(res) as StructureLine | Waits;
    },
    onSettled: invalidate,
  });
}

/**
 * Ends a pay line after `lastDay`. A last day before the line starts marks it as a mistake that is never paid. With a
 * `reason`, which the new payroll wants, it goes to an address that takes it in the body.
 */
export function useRemoveStructureLine() {
  const invalidate = usePayLinesInvalidate();
  return useMutation({
    mutationFn: async ({ lineId, lastDay, reason }: { lineId: string; lastDay: string; reason?: string }) => {
      const res = reason ? await api.post(`/payroll/structure/${lineId}/end`, { lastDay, reason }) : await api.delete(`/payroll/structure/${lineId}`, { params: { lastDay } });
      return apiData(res) as { endReason?: 'REPLACED' | 'REMOVED' | 'CORRECTED' | null } | Waits;
    },
    onSettled: invalidate,
  });
}

// ── Runs ─────────────────────────────────────────────────────────────────────────

export function usePayrollRuns(enabled = true) {
  return useQuery({
    queryKey: keys.runs,
    queryFn: async () => {
      const res = await api.get('/payroll/runs');
      return (res.data.data ?? []) as PayrollRun[];
    },
    enabled,
  });
}

export function usePayrollRun(id: string, enabled = true) {
  return useQuery({
    queryKey: keys.run(id),
    queryFn: async () => {
      const res = await api.get(`/payroll/runs/${id}`);
      return apiData(res) as PayrollRun | FullRun;
    },
    enabled: enabled && !!id,
  });
}

export function useCreatePayrollRun() {
  const qc = useQueryClient();
  const invalidate = usePayrollInvalidate();
  return useMutation({
    mutationFn: async (payload: { periodYear: number; periodMonth: number }) => {
      const res = await api.post('/payroll/runs', payload);
      return apiData(res) as PayrollRun;
    },
    onSuccess: (run) => {
      // In the list at once: the page of the run finds it there by its month.
      qc.setQueryData<PayrollRun[]>(keys.runs, (list) => list && [run, ...list.filter((other) => other.id !== run.id)]);
      invalidate();
    },
  });
}

/*
 * Everything below reloads the run after a refusal too: the usual reason is that someone else moved the run or
 * changed its numbers, and the screen must show that.
 */

export function useGeneratePayroll() {
  const invalidate = usePayrollInvalidate();
  return useMutation({
    mutationFn: async (runId: string) => {
      const res = await api.post(`/payroll/runs/${runId}/generate`);
      return apiData(res) as GenerateResult;
    },
    onSettled: invalidate,
  });
}

export function useReviewPayrollRun() {
  const invalidate = usePayrollInvalidate();
  return useMutation({
    /** `confirmedEmployeeIds`: exactly the people the user was shown as not calculated. */
    mutationFn: async ({ runId, confirmedEmployeeIds }: { runId: string; confirmedEmployeeIds: string[] }) => {
      const res = await api.post(`/payroll/runs/${runId}/review`, { confirmedEmployeeIds });
      return apiData(res) as PayrollRun;
    },
    onSettled: invalidate,
  });
}

export function useApprovePayrollRun() {
  const invalidate = usePayrollInvalidate();
  return useMutation({
    mutationFn: async ({ runId, ...shown }: { runId: string; expectedNetTotal: string; reviewedAt?: string }) => {
      const res = await api.post(`/payroll/runs/${runId}/approve`, shown);
      return apiData(res) as PayrollRun;
    },
    onSettled: invalidate,
  });
}

export function useReturnPayrollRun() {
  const invalidate = usePayrollInvalidate();
  return useMutation({
    mutationFn: async ({ runId, reason }: { runId: string; reason: string }) => {
      const res = await api.post(`/payroll/runs/${runId}/return`, { reason });
      return apiData(res) as PayrollRun;
    },
    onSettled: invalidate,
  });
}

export function usePayPayrollRun() {
  const invalidate = usePayrollInvalidate();
  return useMutation({
    mutationFn: async ({ runId, ...payload }: { runId: string; paymentReference: string; paymentDate: string; expectedNetTotal: string }) => {
      const res = await api.post(`/payroll/runs/${runId}/pay`, payload);
      return apiData(res) as PayrollRun;
    },
    onSettled: invalidate,
  });
}

export function useAddPayslipLine() {
  const invalidate = usePayrollInvalidate();
  return useMutation({
    mutationFn: async ({ payslipId, payload }: { payslipId: string; payload: { name: string; type: PayslipLine['type']; amount: number } }) => {
      const res = await api.post(`/payroll/payslips/${payslipId}/lines`, payload);
      return apiData(res) as PayslipLine;
    },
    onSettled: invalidate,
  });
}

/** The salaries of a paid run, made by the server, which keeps in the history who exported them. */
export function useExportRun() {
  const queryClient = useQueryClient();
  return useMutation({
    // Read as text and not as a file, so a refusal comes with its code and message like any other.
    mutationFn: async (runId: string) => String((await api.get<unknown>(`/payroll/runs/${runId}/export`)).data).replace(/^\uFEFF/, ''),
    // The line is written before the file is sent, so it can be there even when the answer got lost.
    onSettled: () => queryClient.invalidateQueries({ queryKey: ['hr-history'] }),
  });
}

export function useRemovePayslipLine() {
  const invalidate = usePayrollInvalidate();
  return useMutation({
    mutationFn: async (lineId: string) => {
      const res = await api.delete(`/payroll/payslips/lines/${lineId}`);
      return apiData(res);
    },
    onSettled: invalidate,
  });
}
