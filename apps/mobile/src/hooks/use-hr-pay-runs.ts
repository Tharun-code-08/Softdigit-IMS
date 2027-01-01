import { useCallback, useEffect, useState } from 'react';
import { useIsFetching, useQuery, useQueryClient } from '@tanstack/react-query';
import { api } from '@/api/client';
import { useHrRuns } from '@/hooks/use-hr-payroll';
import { LOOK_AGAIN } from '@/hooks/use-hr-payslips';
import { unwrapData } from '@/lib/envelope';
import type { RunBank } from '@/lib/hr/bank-pay';
import { describeError } from '@/lib/errors';
import { differenceOf } from '@/lib/hr/check-text';
import { fetchEveryRow } from '@/lib/hr/fetch-file';
import { hrKeys } from '@/lib/hr/hr-keys';
import type { ListedRun } from '@/lib/hr/pay-types';
import { isOtherRun, withMonth } from '@/lib/hr/payroll-format';
import type { PersonRef } from '@/lib/hr/people';
import { isFullRun, type FullRun, type PayrollRun, type RunCheck, type RunPayments } from '@/lib/hr/run-types';
import { isDone } from '@/lib/hr/run-view';
import { isMaking } from '@/lib/hr/slip-release';

/** A payroll run with its check and its payments. `isInFront`: nothing is asked behind another page, and coming back from one reads it again. */

const FRESH_FOR = 5_000;
const pathOf = (runId: string) => `/payroll/runs/${encodeURIComponent(runId)}`;

export const payRunQuery = (runId: string) => ({
  queryKey: hrKeys.payRunDetails(runId),
  queryFn: async (): Promise<PayrollRun> => withMonth(unwrapData<PayrollRun>((await api.get(pathOf(runId))).data)),
});
/** Once payslips are given out the server makes their PDFs, and the page looks again until each one is there. */
const isMakingPdfs = (run: PayrollRun | undefined) => run !== undefined && isFullRun(run) && run.payslips.some(isMaking);
export const usePayRun = (runId: string, isInFront: boolean) =>
  useQuery({ ...payRunQuery(runId), enabled: isInFront && runId !== '', staleTime: FRESH_FOR, refetchInterval: ({ state }) => (isMakingPdfs(state.data) ? LOOK_AGAIN : false) });

/** The runs that one of the new payroll is compared with: of the Owner's own only these, of every other those of HR. Undefined until they are known. */
function useRunsOfKind({ ownerOnly }: Pick<FullRun, 'ownerOnly'>, isInFront: boolean): ListedRun[] | undefined {
  const isOwn = ownerOnly === true;
  const ofHr = useHrRuns('MONTHLY', isInFront && !isOwn).data;
  const all = useHrRuns('ALL', isInFront && isOwn).data;
  return isOwn ? all?.filter((run) => run.ownerOnly && !isOtherRun(run)) : ofHr;
}

/**
 * The check of a run of the new payroll in draft or in review. The run and its check are two answers, and one of them can be older: both are
 * read again once by themselves for each difference, so that it can never go round in a circle, and then on request. `isReady`: they fit
 * together and are of now, so that a step can go by them.
 */
export function useRunCheck(run: FullRun, isInFront: boolean) {
  const { id, outOfDate, payslips } = run;
  const queryClient = useQueryClient();
  const query = useQuery({
    queryKey: hrKeys.payRunCheck(id),
    enabled: isInFront && !isDone(run),
    staleTime: 0,
    queryFn: async () => unwrapData<RunCheck>((await api.get(`${pathOf(id)}/check`)).data),
  });
  const readRun = useCallback(() => void queryClient.invalidateQueries({ queryKey: hrKeys.payRunDetails(id), exact: true }), [queryClient, id]);
  const readBoth = useCallback(() => void queryClient.invalidateQueries({ queryKey: hrKeys.payRun(id) }), [queryClient, id]);
  const isReading = useIsFetching({ queryKey: hrKeys.payRun(id) }) > 0;
  const check = query.data;

  // The check is newer than the run: only the run says whether it has to be calculated again.
  const isBehind = !!check && check.upToDate === (outOfDate === true) && payslips.length > 0;
  useEffect(() => {
    if (isBehind) readRun();
  }, [isBehind, query.dataUpdatedAt, readRun]);
  // Somebody approved the run meanwhile, and there is no check for it any more.
  const isOver = query.isError && describeError(query.error).code === 'RUN_STATUS_CHANGED';
  useEffect(() => {
    if (isOver) readRun();
  }, [isOver, query.errorUpdatedAt, readRun]);

  const difference = differenceOf(run, check);
  const [seen, setSeen] = useState<readonly string[]>([]);
  const isNewDifference = difference !== '' && !isReading && !seen.includes(difference);
  useEffect(() => {
    if (!isNewDifference) return;
    setSeen((before) => [...before, difference]);
    readBoth();
  }, [isNewDifference, difference, readBoth]);

  const runs = useRunsOfKind(run, isInFront && check?.comparedWith === null);
  return {
    query,
    check,
    /** Of the same kind as this one, once nothing was compared. */
    runs,
    difference: difference === '' || query.isRefetchError ? null : isReading || isNewDifference ? ('READING' as const) : ('STAYS' as const),
    isReady: check !== undefined && difference === '' && !query.isRefetchError,
    readBoth,
  };
}

/** While a connected bank has some of the payments its answer can come at any moment. */
const ASK_AGAIN = 15_000;
/** So long an answer still counts while a newer one is on its way. */
const STILL_NEW = 30_000;
/**
 * Who was paid by an approved run, and the bank files that people still stand in. Never an old answer: whoever goes by it must have the newest.
 * `isFresh`: nothing newer is on its way. `isCurrent`: for a page that reads it again by itself, whose buttons would go off and on otherwise.
 */
export function useRunPayments(runId: string, enabled: boolean) {
  const query = useQuery({
    queryKey: hrKeys.payRunPayments(runId),
    enabled,
    staleTime: 0,
    queryFn: async () => unwrapData<RunPayments>((await api.get(`${pathOf(runId)}/payments`)).data),
    refetchInterval: ({ state }) => (state.data?.payments.some((payment) => payment.state === 'SENT') ? ASK_AGAIN : false),
  });
  const { data, dataUpdatedAt, isFetchedAfterMount, isFetching, isError } = query;
  const isNewest = data !== undefined && isFetchedAfterMount && !isError;
  return { ...query, isFresh: isNewest && !isFetching, isCurrent: isNewest && (!isFetching || Date.now() - dataUpdatedAt < STILL_NEW) };
}

/**
 * The bank from which the people of a run can be paid. Only the Owner is told. Null without one, and while nobody knows: then the page stands as it does
 * without a bank. `isCurrent`: as of the payments, without it nobody pays.
 */
export function useRunBank(runId: string, enabled: boolean): { bank: RunBank | null; isCurrent: boolean } {
  const { data, isError, isFetchedAfterMount } = useQuery({
    queryKey: hrKeys.payRunBank(runId),
    enabled,
    staleTime: 0,
    retry: false,
    queryFn: async () => unwrapData<{ bank?: RunBank | null } | null>((await api.get(`${pathOf(runId)}/bank-release`)).data)?.bank ?? null,
  });
  return { bank: data ?? null, isCurrent: isFetchedAfterMount && !isError };
}

/** Everybody whose pay the Owner has hidden. Only the Owner may ask: the server tells nobody else who they are. */
export function useHiddenPeople() {
  return useQuery({
    queryKey: hrKeys.hiddenPeople,
    staleTime: FRESH_FOR,
    queryFn: async (): Promise<PersonRef[]> => {
      const everybody = await fetchEveryRow<PersonRef & { payHidden?: boolean }>('/employees', { state: 'all' });
      // Of all the others nothing is kept.
      return everybody.filter(({ payHidden }) => payHidden === true).map(({ id, name, employeeCode }) => ({ id, name, employeeCode }));
    },
  });
}
