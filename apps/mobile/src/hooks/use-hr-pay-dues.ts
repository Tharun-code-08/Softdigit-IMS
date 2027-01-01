import { useEffect, useState } from 'react';
import { useQuery } from '@tanstack/react-query';
import { api } from '@/api/client';
import { unwrapData } from '@/lib/envelope';
import { correctionsPath, fileCheckAsked, type FileAsked } from '@/lib/hr/due-form';
import { DUE_WORDS } from '@/lib/hr/due-text';
import type { Due, FileCheck, PfFinding } from '@/lib/hr/due-types';
import { hrKeys } from '@/lib/hr/hr-keys';

/** What the company owes to the state for its pay, and the file for PF. `isInFront`: nothing is asked behind another page. A change goes with useHrSender(PAYROLL_CHANGES). */

const FRESH_FOR = 5_000;
const fetchDues = async () => unwrapData<Due[]>((await api.get('/payroll/dues')).data);

/** In the order of the server: what is still to pay by its last day, and then what is paid. Needs `payroll:read` and the new payroll. */
export const useHrDues = (isInFront: boolean) => useQuery({ queryKey: hrKeys.payDues, enabled: isInFront, staleTime: FRESH_FOR, queryFn: fetchDues });

/** One due as it is now, not as it is kept. The server has them only together. */
export async function readDue(id: string): Promise<Due> {
  const due = (await fetchDues()).find((one) => one.id === id);
  if (!due) throw new Error(DUE_WORDS.gone);
  return due;
}

type Reading = { dataUpdatedAt: number; isFetching: boolean; isError: boolean; refetch: () => Promise<unknown> };
/**
 * For a window that changes something by what the page has loaded: reads it again when the window opens. `isFresh`: it was read since then
 * and is not being read at the moment, such as after a refusal. `retry`: it could not be read.
 */
export function useReadSinceOpen({ dataUpdatedAt, isFetching, isError, refetch }: Reading): { isFresh: boolean; retry: (() => void) | null } {
  const [openedAt] = useState(Date.now);
  useEffect(() => void refetch(), [refetch]);
  return { isFresh: dataUpdatedAt >= openedAt && !isFetching && !isError, retry: isError && !isFetching ? () => void refetch() : null };
}

/** What stops the file for PF and what has to be known before it is made. Read anew for each window. Needs `employee:private` too. */
export function useDueFileCheck(due: Pick<Due, 'id'>, file: FileAsked) {
  const { path, params } = fileCheckAsked(due, file);
  return useQuery({ queryKey: hrKeys.payDueCheck(due.id, file), staleTime: 0, queryFn: async () => unwrapData<FileCheck>((await api.get(path, { params })).data) });
}

/** What changed since the approved returns and goes into no file. Needs `employee:private` too. */
export const useDueCorrections = (id: string, enabled: boolean) =>
  useQuery({ queryKey: hrKeys.payDueCorrections(id), enabled, staleTime: FRESH_FOR, queryFn: async () => unwrapData<PfFinding[]>((await api.get(correctionsPath(id))).data) });
