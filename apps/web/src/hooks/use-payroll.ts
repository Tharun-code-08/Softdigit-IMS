import { useCallback } from 'react';
import { useIsFetching, useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { api } from '@/api/client';
import { apiData } from '@/lib/api-data';
import { getApiErrorCode } from '@/lib/api-error';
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
  /** People who have a payslip in this run and whose pay was hidden since, so that nobody but the Owner is shown it. */
  hiddenSinceCount?: number;
  /** Building now would give other payslips. Only ever true in a draft or a run in review. */
  outOfDate?: boolean;
  /** The server asks whoever approves a run that is out of date whether they know it. An older one leaves this out, and refuses the answer. */
  asksOutOfDate?: boolean;
  payslips?: Payslip[];
  /** When it was sent for review. Approving names it, so that another review is never approved by mistake. */
  reviewedAt?: string | null;
  /** What this person may do with the run now. An older server leaves it out. */
  actions?: RunAction[];
};
type Named = { id: string; name: string };
/** LEAVER: the last pay of one person. EXTRA: beside the monthly run, for some people. */
export type RunType = 'MONTHLY' | 'LEAVER' | 'EXTRA';
export type RunAction = 'generate' | 'review' | 'approve' | 'return' | 'pay' | 'release';

type AmountOfDays = { from: string; to: string; amount: string };
/** The numbers that a line of the new payroll was worked out with, as they were then. Days are included on both sides. */
/** Behind the pay of a month whose days come from attendance. `divisor`: so many days divide the pay. `isCapped`: less was cut than day by day. `isAbsent`: absent on every working day. */
export type ClosedMonth = { divisor: number; cutMinutes: number; isCapped: boolean; isAbsent: boolean };
export type LineDetail =
  | { of: 'MONTH'; amounts: AmountOfDays[]; monthDays: number; employed: { from: string; to: string }; unpaidDays: string; reduced: boolean; closed?: ClosedMonth }
  /** `rate`: the average an hour, for the hours and for the free days. `freeDayHours`: so many hours a free day counts. */
  | { of: 'HOURS'; amounts: AmountOfDays[]; employed: { from: string; to: string }; hours: string; freeDays: string; freeDayHours: number; rate: string; closed?: true }
  /** A weekly day off of the month before, whose week ended in this one. */
  | { of: 'DAY_OFF'; date: string; hours: string; rate: string }
  /** `pay`: the earnings per month. `rate`: those per hour. Extra time is paid at twice the two together. */
  | { of: 'EXTRA'; pay: string; rate: string; hours: string; extraHours: string; closed?: true }
  | { of: 'HOLIDAY'; dayPay: string; days: string }
  /** CEILING: only so much of the wages counts. FULL_PAY: the employee pays on more than that. */
  | { of: 'PF'; percent: number; /** Null when this person may not know them. */ wages: string | null; on: 'WAGES' | 'CEILING' | 'FULL_PAY'; /** What other runs took for the same month. */ before?: string | null }
  | { of: 'ESI'; percent: number; wages: string | null; before?: string | null }
  /** `income`: of half of the tax year before; null: not known. `amount`: of the whole half-year. `taken`: before this month. Whole rupees but for `taken`. Without the last two the line says only what this month takes. */
  | { of: 'PROFESSIONAL_TAX'; halfYear: string; place: { id: string; name: string }; income: number | null; amount: number | null; taken: string | null; chosen: boolean }
  /** The share of the employee for an earlier month, and what the company pays for it. */
  | { of: 'PF_MISSED'; month: string; wages: string; employee: string; pension: string; employer: string; insurance: string; paidBy: PfMissedPayer; consent: string | null }
  /** A deduction that did not fit whole into so many percent of the pay. */
  | { of: 'CUT'; asked: string; left: string; /** Null: this run takes no such deduction. */ percent: number | null }
  /** Unused leave: `pay` of the months from `from` to `to`, by the days worked in them. */
  | { of: 'LEAVE'; days: string; pay: string; worked: string; /** Null: the last month before those that count. */ from: string | null; to: string | null }
  /** What an earlier month left over: so much was open, and so much still is. */
  | { of: 'OWED'; month: string; open: string; left: string }
  /** For an earlier month. `should`, `paid`: null when this person may not know them. */
  | { of: 'ARREARS'; should: string | null; paid: string | null; givenUp: string; counts: string; parts: readonly LinePart[]; withOwners: boolean }
  /** `open`: before this payslip. `asked`: what was planned. `left`: after it. */
  | { of: 'ADVANCE'; givenOn: string; open: string; asked: string; left: string }
  | { of: 'OVERPAID'; month: string; open: string; left: string; found: boolean; parts: readonly LinePart[] };
/** The parts of the pay in a difference. They add up to it, so one of them can be below 0. */
export type LinePart = { componentId: string | null; name: string; amount: string };
/** Who pays the share of the employee of PF that was missed. */
export type PfMissedPayer = 'COMPANY' | 'EMPLOYEE';

export type FullPayslipLine = PayslipLine & {
  isManual: false;
  kind: Exclude<SalaryPartKind, 'OLD_STATUTORY'> | 'EXTRA_TIME' | 'HOLIDAY_WORK' | 'ARREARS_BY_HAND' | 'PF' | 'ESI' | 'INCOME_TAX' | 'COURT_ORDER' | 'PF_MISSED' | 'PROFESSIONAL_TAX' | 'WELFARE_FUND' | 'ARREARS' | 'ADVANCE' | 'OVERPAID' | 'LEAVE_PAID_OUT' | 'NOTICE_PAY' | 'GRATUITY';
  /** From the pay, by a rule, typed for the month, left over from an earlier one, or for an earlier month that was paid too little. */
  source: 'PAY' | 'RULE' | 'INPUT' | 'OWED' | 'ARREARS';
  /** The earlier month (YYYY-MM). Only with the source ARREARS. */
  month?: string | null;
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
export type PayslipNote = { code: 'NEGATIVE_NET' | 'OVER_HALF' | 'COVER_CHANGED' | 'INCOME_TAX_LIKELY' | 'NO_PAN' | 'PT_MOVED' | 'PT_OVER_LIMIT' | 'DAY_OFF_BEFORE' | 'NO_SHIFT_DAYS' | 'PT_WITH_OWNER'; text: string; link: string };
/** What stands on a payslip about the person and the month, as it was when the run was sent for review. */
export type PayslipFacts = {
  designation: string | null;
  department: string | null;
  shop: string | null;
  days: { month: number; employed: number; unpaid: string; /** Null for somebody who is paid per month only. */ hours: string | null };
};
export type FullPayslip = Omit<Payslip, 'lines'> & {
  lines: FullPayslipLine[];
  /** The month that it is for (YYYY-MM): somebody can have one for an earlier month beside that of the run. An older server leaves out both. */
  month?: string;
  /** Whether it has the normal pay of that month, and not only arrears. */
  holdsMonth?: boolean;
  /** Both null or left out for a draft that was calculated before there were PF and ESI. */
  employer?: CompanyPart | null;
  wages?: CountedWages | null;
  /** Of now, and only in a draft and in review. */
  notes?: PayslipNote[];
  /** Null: there is no payslip of the month before, or its run is not finished. An older server leaves out this and the next two. */
  lastMonthNet?: string | null;
  /** Why the net pay is another one, in words, the biggest difference first. */
  causes?: string[];
  /** Null in a draft. */
  facts?: PayslipFacts | null;
  /** How it was given out, once the run is approved. An older server leaves it out. */
  release?: PayslipRelease;
};
/** Of a run that is approved: nobody, some or everybody. */
export type PaidState = 'NONE' | 'PART' | 'ALL';
/**
 * Where a run stands in the books. NO_ENTRY: approved without one, and the books are in use now. NOTHING: every amount is 0. `mustKnow`:
 * whose pay can be read there. Only whoever may approve the run is told, and says that they know it.
 */
export type RunBooks = { state: 'NOT_IN_USE' | 'BEFORE_START' | 'WILL_BOOK' | 'BOOKED' | 'NO_ENTRY' | 'NOTHING'; day: string; mustKnow: string | null; /** Without an entry: nobody was paid yet, so approving it again makes one. */ mayApproveAgain: boolean };
/** A sum of a run of the new payroll. Null: the run holds pay that is hidden from this person. */
type RunSum = string | null;
type RunSums = { grossTotal?: RunSum; deductionsTotal?: RunSum; netTotal?: RunSum };
/** A run of the new payroll. */
export type FullRun = Omit<PayrollRun, 'method' | 'notCalculated' | 'payslips' | keyof RunSums> & RunSums & {
  method: 'FULL';
  notCalculated: OpenPerson[] | null;
  /** The day on which the salaries are due (YYYY-MM-DD). Null for an extra run. An older server leaves it out. */
  payDue?: string | null;
  /** An older server leaves it out, and has only monthly ones. */
  type?: RunType;
  /** Of a leaver run: the last working day it was made for. */
  lastDay?: string | null;
  /** Of a leaver or an extra run: who is in it, as far as this person may know. */
  people?: Named[];
  /** Another one after every calculation that changes a payslip. Null without payslips. */
  calculation?: string | null;
  /** Whether the people that this person sees are paid. An older server, which has no payments, leaves it out. */
  paid?: PaidState;
  /** For the people whose pay is hidden. Nobody but the Owner is ever told that it exists. */
  ownerOnly?: boolean;
  /** An older server, which writes nothing into the books, leaves it out. */
  books?: RunBooks;
  /** Only in the Owner's own run: what to know before it is sent for review or back. Null: nothing. */
  warning?: string | null;
  /** In review: why this person may not approve it. Null: they may. */
  cannotApprove?: string | null;
  payslips: FullPayslip[];
  /** People whose month another run has. Only those whom this person may know of. */
  elsewhere?: { id: string; name: string; runId: string }[];
  /** All payslips together. `pfAdmin`: the admin charge for the PF of the payslips that this person sees. */
  employer?: (CompanyPart & { pfAdmin: string }) | null;
};
/** A run in the list of runs, which has both payrolls. The new one also says when the salaries are due. */
export type ListedRun = Omit<PayrollRun, 'method' | keyof RunSums> & RunSums & { method?: 'SIMPLE' | 'FULL'; payDue?: string | null; ownerOnly?: boolean; type?: RunType; lastDay?: string | null; people?: Named[]; paid?: PaidState };

/** One point of the check of a run. The hash is another one as soon as anything about the point is. */
export type Finding = { code: string; /** Null for a point about the company. */ employeeId: string | null; name: string | null; text: string; /** Null: there is no page of HR for it. */ link: string | null; hash: string };
/** What has to be put right before a run is sent for review, and what somebody has to look at. Only what this person may know. */
export type RunCheck = {
  /** Of the run that this check is about, as in FullRun. */
  calculation: string | null;
  reviewedAt: string | null;
  /** Whether calculating now would give the same payslips. */
  upToDate: boolean;
  mustFix: Finding[];
  lookAt: Finding[];
  /** The review of the payroll before this one. */
  since: string | null;
  /** Whose pay was changed after `since`. An older server also names whose pay was changed after the review of this run. */
  salaryChanged: { id: string; name: string }[];
  /** Whose pay was changed after the review of this run, so it is not in its numbers. An older server leaves it out. */
  changedAfterReview?: { id: string; name: string }[];
  /** The month (YYYY-MM) with whose payslips these were compared. Null: it has no finished run. */
  comparedWith: string | null;
  /** How many people have a bank or ID number that could not be read, and so was not compared. */
  unread: number;
};
export type ConfirmedPoint = Pick<Finding, 'code' | 'employeeId' | 'hash'>;

const MONTHS = ['January', 'February', 'March', 'April', 'May', 'June', 'July', 'August', 'September', 'October', 'November', 'December'];
export const MONTH_NAMES = MONTHS;

const keys = {
  all: ['payroll'] as const,
  components: ['payroll', 'components'] as const,
  structures: (employeeId: string) => ['payroll', 'structure', employeeId] as const,
  runs: ['payroll', 'runs'] as const,
  allRuns: ['payroll', 'runs', 'all'] as const,
  run: (id: string) => ['payroll', 'runs', id] as const,
  check: (id: string) => ['payroll', 'runs', id, 'check'] as const,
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

/** Never has a run of the Owner's own: each month has at most one run here. */
export function usePayrollRuns(enabled = true) {
  return useQuery({
    queryKey: keys.runs,
    queryFn: async () => {
      const res = await api.get('/payroll/runs');
      return (res.data.data ?? []) as ListedRun[];
    },
    enabled,
  });
}

/** All of them: also leaver and extra runs, and for the Owner those for the people whose pay is hidden. */
export function useAllPayrollRuns(enabled = true) {
  return useQuery({
    queryKey: keys.allRuns,
    queryFn: async () => {
      try {
        return (apiData(await api.get('/payroll/runs', { params: { types: 'ALL' } })) ?? []) as ListedRun[];
      } catch (error: unknown) {
        // An older server refuses the word, and has no such runs.
        if ((error as { response?: { status?: number } }).response?.status !== 400) throw error;
        return (apiData(await api.get('/payroll/runs')) ?? []) as ListedRun[];
      }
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

/** The two lists of a run of the new payroll in draft or in review. They are of now, so an older answer is only shown until the next one. */
export function useRunCheck(id: string, enabled = true) {
  const query = useQuery({
    queryKey: keys.check(id),
    queryFn: async () => apiData(await api.get(`/payroll/runs/${id}/check`)) as RunCheck,
    enabled: enabled && !!id,
    staleTime: 0,
  });
  return { ...query, isError: query.isLoadingError };
}

/** The run and its check are two requests. `run` reads the run alone again, `both` its check too. */
export function useReadAgain(id: string) {
  const qc = useQueryClient();
  const run = useCallback(() => void qc.invalidateQueries({ queryKey: keys.run(id), exact: true }), [qc, id]);
  const both = useCallback(() => void qc.invalidateQueries({ queryKey: keys.run(id) }), [qc, id]);
  return { run, both, isReading: useIsFetching({ queryKey: keys.run(id) }) > 0 };
}

type NewRun =
  | { periodYear: number; periodMonth: number; ownerOnly?: true }
  /** `key`: made once, so that sending it twice starts one run. */
  | { type: 'LEAVER'; employeeIds: string[]; key: string }
  | { type: 'EXTRA'; periodYear: number; periodMonth: number; employeeIds: string[]; ownerOnly?: true; key: string };

export function useCreatePayrollRun() {
  const qc = useQueryClient();
  const invalidate = usePayrollInvalidate();
  return useMutation({
    /** `ownerOnly`: the Owner's own run, for the people whose pay is hidden. */
    mutationFn: async (payload: NewRun) => {
      const res = await api.post('/payroll/runs', payload);
      return apiData(res) as PayrollRun;
    },
    onSuccess: (run, payload) => {
      // In the list at once: the page of the run finds it there by its month. One of the Owner's own opens by its id.
      if (!('type' in payload) && !payload.ownerOnly) qc.setQueryData<ListedRun[]>(keys.runs, (list) => list && [run, ...list.filter((other) => other.id !== run.id)]);
    },
    // After a refusal and a lost answer too: the run may be there already.
    onSettled: invalidate,
  });
}

/** Only the draft of a leaver or an extra run. */
export function useDeletePayrollRun() {
  const invalidate = usePayrollInvalidate();
  return useMutation({
    mutationFn: async (runId: string) => { await api.delete(`/payroll/runs/${runId}`); },
    onSettled: invalidate,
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

/** The newest check, which comes with the refusal when a point has changed since it was confirmed. */
function checkOf(error: unknown): RunCheck | null {
  if (getApiErrorCode(error) !== 'FINDINGS_CHANGED') return null;
  const check = (error as { response?: { data?: { error?: { details?: { check?: Partial<RunCheck> | null } | null } } } }).response?.data?.error?.details?.check;
  return Array.isArray(check?.lookAt) && Array.isArray(check.mustFix) ? (check as RunCheck) : null;
}

export function useReviewPayrollRun() {
  const qc = useQueryClient();
  const invalidate = usePayrollInvalidate();
  return useMutation({
    /**
     * `confirmedEmployeeIds`: exactly the people the user was shown as not calculated. `confirmed`: the points that were
     * ticked, for a run of the new payroll, and `calculation` the payslips that they are about.
     */
    mutationFn: async ({ runId, ...shown }: { runId: string } & ({ confirmedEmployeeIds: string[] } | { calculation: string | null; confirmed: ConfirmedPoint[] })) => {
      const res = await api.post(`/payroll/runs/${runId}/review`, shown);
      return apiData(res) as PayrollRun;
    },
    onError: (error, { runId }) => {
      const check = checkOf(error);
      if (check) qc.setQueryData(keys.check(runId), check);
    },
    onSettled: invalidate,
  });
}

export function useApprovePayrollRun() {
  const invalidate = usePayrollInvalidate();
  return useMutation({
    mutationFn: async ({ runId, ...shown }: { runId: string; expectedNetTotal: string; reviewedAt?: string; knowsBooks?: true; knowsOutOfDate?: true }) => {
      const res = await api.post(`/payroll/runs/${runId}/approve`, shown);
      return apiData(res) as PayrollRun;
    },
    onSettled: invalidate,
  });
}

export function useReturnPayrollRun() {
  const invalidate = usePayrollInvalidate();
  return useMutation({
    /** `notPaidBy`: the bank files of which somebody has just said that they pay nobody. `status`: the state that was on the page, for a run of the new payroll. The server refuses when the run has another one now. */
    mutationFn: async ({ runId, ...asked }: { runId: string; reason: string; status?: PayrollRun['status']; notPaidBy?: string[] }) => {
      const res = await api.post(`/payroll/runs/${runId}/return`, asked);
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

/** The name that the server gave a file. Null when it cannot be read. */
export const fileNameIn = (headers: unknown): string | null => /filename="?([^";]+)"?/.exec(String((headers as Record<string, unknown> | undefined)?.['content-disposition'] ?? ''))?.[1] ?? null;

/** The salaries of a paid run, made by the server, which keeps in the history who exported them. */
export function useExportRun() {
  const queryClient = useQueryClient();
  return useMutation({
    // Read as text and not as a file, so a refusal comes with its code and message like any other.
    mutationFn: async (runId: string) => {
      const { data, headers } = await api.get<unknown>(`/payroll/runs/${runId}/export`);
      return { content: String(data).replace(/^\uFEFF/, ''), name: fileNameIn(headers) };
    },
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
