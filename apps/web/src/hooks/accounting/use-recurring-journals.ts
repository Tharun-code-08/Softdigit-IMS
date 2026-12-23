import { useQuery, useQueryClient } from '@tanstack/react-query';
import { api } from '@/api/client';
import { useAuthStore } from '@/store/authStore';
import { accountingKeys } from './use-accounting-status';
import type { JournalEntryStatus, JournalEntryType, JournalLineInput, PartyType } from './use-journal-entries';
import { apiData } from '@/lib/api-data';
import { patchIn, removeIn, useOptimisticMutation, type OptimisticPatch } from '@/lib/optimistic';

/** How often a recurring journal is made (accounting roadmap 6.6). */
export type RecurringFrequency = 'DAILY' | 'WEEKLY' | 'MONTHLY' | 'QUARTERLY' | 'HALF_YEARLY' | 'YEARLY';
export type RecurringStatus = 'ACTIVE' | 'PAUSED' | 'ENDED';
export type RecurringRunStatus = 'POSTED' | 'PENDING_APPROVAL' | 'DRAFT' | 'FAILED';

export const FREQUENCY_LABEL: Record<RecurringFrequency, string> = {
  DAILY: 'Every day',
  WEEKLY: 'Every week',
  MONTHLY: 'Every month',
  QUARTERLY: 'Every quarter',
  HALF_YEARLY: 'Every six months',
  YEARLY: 'Every year',
};
export const RECURRING_STATUS_LABEL: Record<RecurringStatus, string> = { ACTIVE: 'Running', PAUSED: 'Paused', ENDED: 'Ended' };
export const RUN_STATUS_LABEL: Record<RecurringRunStatus, string> = { POSTED: 'Posted', PENDING_APPROVAL: 'Sent for approval', DRAFT: 'Left as a draft', FAILED: 'Failed' };

export type RecurringLine = {
  lineNo: number;
  accountId: string;
  shopId: string | null;
  costCenterId: string | null;
  partyType: PartyType | null;
  partyId: string | null;
  debit: string;
  credit: string;
  remarks: string | null;
  /** Accounting dimensions: { dimensionId: valueId }. */
  dimensions?: Record<string, string>;
};

export type RecurringRun = { id: string; date: string; status: RecurringRunStatus; journalEntryId: string | null; note: string | null; at: string };

export type RecurringJournal = {
  id: string;
  name: string;
  entryType: JournalEntryType;
  reference: string | null;
  remarks: string | null;
  frequency: RecurringFrequency;
  startDate: string;
  endDate: string | null;
  repeatOnLastDay: boolean;
  postAutomatically: boolean;
  approverId: string | null;
  status: RecurringStatus;
  nextRunDate: string | null;
  lastRunDate: string | null;
  amount: string;
  /** The next few dates it will be made on. */
  upcoming: string[];
  lines: RecurringLine[];
  lastRun?: RecurringRun | null;
};

export type RecurringJournalDetail = RecurringJournal & { runs: (RecurringRun & { journal: { entryNumber: string; status: JournalEntryStatus } | null })[] };

export type RecurringJournalInput = {
  name: string;
  entryType: JournalEntryType;
  reference?: string;
  remarks?: string;
  frequency: RecurringFrequency;
  startDate: string;
  endDate: string | null;
  repeatOnLastDay: boolean;
  postAutomatically: boolean;
  approverId: string | null;
  lines: JournalLineInput[];
};

export type RecurringRunSummary = { made: number; posted: number; pendingApproval: number; drafts: number; failed: { name: string; date: string; reason: string }[] };

const unwrap = <T,>(res: { data?: unknown }) => apiData<T>(res);
const useTenant = () => useAuthStore((s) => s.user?.companyId ?? s.user?.id ?? 'anon');
const BASE = '/accounting/recurring-journals';

export function useRecurringJournals() {
  const tenant = useTenant();
  return useQuery({
    queryKey: [...accountingKeys.all, 'recurring-journals', tenant],
    queryFn: async () => unwrap<RecurringJournal[]>(await api.get(BASE)),
  });
}

export function useRecurringJournal(id: string | null) {
  const tenant = useTenant();
  return useQuery({
    queryKey: [...accountingKeys.all, 'recurring-journal', tenant, id ?? ''],
    queryFn: async () => unwrap<RecurringJournalDetail>(await api.get(`${BASE}/${id}`)),
    enabled: Boolean(id),
  });
}

function useRecurringMutation<I, O>(fn: (input: I) => Promise<O>, optimistic?: (input: I) => OptimisticPatch[]) {
  const qc = useQueryClient();
  return useOptimisticMutation({ mutationFn: fn, optimistic, onSuccess: () => qc.invalidateQueries({ queryKey: accountingKeys.all }) });
}

export const useSaveRecurringJournal = () =>
  useRecurringMutation(async ({ id, input }: { id?: string; input: RecurringJournalInput }) => unwrap<RecurringJournal>(id ? await api.patch(`${BASE}/${id}`, input) : await api.post(BASE, input)), ({ id, input }) => (id ? patchIn(accountingKeys.all, id, input) : []));
export const useRecurringAction = () =>
  useRecurringMutation(async ({ id, action }: { id: string; action: 'pause' | 'resume' | 'end' }) => unwrap<RecurringJournal>(await api.post(`${BASE}/${id}/${action}`, {})), ({ id, action }) => patchIn(accountingKeys.all, id, { status: ({ pause: 'PAUSED', resume: 'ACTIVE', end: 'ENDED' } as const)[action] }));
export const useDeleteRecurringJournal = () => useRecurringMutation(async (id: string) => unwrap<{ deleted: true }>(await api.delete(`${BASE}/${id}`)), (id) => removeIn(accountingKeys.all, id));
/** Makes every date due up to today, as the nightly job does. */
export const useRunRecurringJournals = () => useRecurringMutation(async () => unwrap<RecurringRunSummary>(await api.post(`${BASE}/run`, {})));
export const useRetryRecurringRun = () => useRecurringMutation(async (runId: string) => unwrap<RecurringRunSummary>(await api.post(`${BASE}/runs/${runId}/retry`, {})));

/** "Posted 2 · 1 left as a draft · 1 failed: …" for a run's toast. */
export function describeRun(summary: RecurringRunSummary): string {
  const parts = [
    summary.posted ? `${summary.posted} posted` : '',
    summary.pendingApproval ? `${summary.pendingApproval} sent for approval` : '',
    summary.drafts ? `${summary.drafts} left as a draft` : '',
    summary.failed.length ? `${summary.failed.length} failed (${summary.failed[0].name}, ${summary.failed[0].date}: ${summary.failed[0].reason})` : '',
  ].filter(Boolean);
  return parts.length ? parts.join(' · ') : 'Nothing is due yet';
}
