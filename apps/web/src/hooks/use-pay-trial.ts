import { useMutation } from '@tanstack/react-query';
import { api } from '@/api/client';
import { apiData } from '@/lib/api-data';
import type { NumberKind } from './use-pay-inputs';
import type { CompanyPart, LineDetail } from './use-payroll';

/** A month worked out in the new way, beside the run of the payroll of before. Nothing of it is stored. */
export type TrialSums = { gross: string; deductions: string; net: string };
export type TrialPerson = {
  employee: { id: string; name: string; employeeCode: string };
  employedDays: number;
  /** The numbers that can be typed for this person. */
  takes: NumberKind[];
  /** What is still open, and how it was worked out here all the same. */
  said: { code: string; text: string; link: string }[];
  /** Null: something has to be put right first, and `said` has it. */
  now: (TrialSums & { lines: { name: string; type: 'EARNING' | 'DEDUCTION'; amount: string; detail: LineDetail | null }[] }) | null;
  /** Null: no payslip in the run of before. */
  before: TrialSums | null;
  difference: string | null;
  causes: string[];
};
export type Trial = {
  month: string;
  /** What holds for the whole company. */
  notes: string[];
  /** Whether there is a run of the payroll of before to compare with. */
  hasRun: boolean;
  /** People who are left out, because only the Owner sees their pay. */
  ownerOnlyCount: number;
  employer: CompanyPart & { pfAdmin: string };
  totals: { now: TrialSums; before: TrialSums | null };
  people: TrialPerson[];
};
export type TrialNumber = { employeeId: string; kind: NumberKind; number: string };

export const usePayTrial = () =>
  useMutation({ mutationFn: async (asked: { month: string; numbers: TrialNumber[] }) => apiData(await api.post('/payroll/trial', asked)) as Trial });
