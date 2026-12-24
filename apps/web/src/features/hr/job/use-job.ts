import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { read, save } from '../api/stand-in';
import * as server from './job-stand-in';
import type { JobChange, LastDayEntry, Opened } from './job-types';

/*
  The job of one person. To connect it, put the calls named in the comments in place of the stand-in and move this file
  to `@/hooks`.
*/
const key = (employeeId: string) => ['hr', 'job', employeeId] as const;

/** GET /employees/:id/job */
export const useJob = (employeeId: string) => useQuery({ queryKey: key(employeeId), queryFn: () => read(() => server.job(employeeId)), retry: false });

/** The shops, departments and employees the site has already. */
export const useJobChoices = (employeeId: string) => useQuery({ queryKey: ['hr', 'job-choices', employeeId], queryFn: () => read(() => server.jobChoices(employeeId)) });

function useJobMutation<T>(work: (input: T) => unknown) {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: (input: T) => save(() => work(input)),
    // The manager of one person is the team of another.
    // Also after a refusal: it often means that somebody else changed the job.
    onSettled: () => queryClient.invalidateQueries({ queryKey: ['hr'] }),
  });
}

/** POST /employees/:id/job */
export const useChangeJob = (employeeId: string) => useJobMutation((change: JobChange) => server.changeJob(employeeId, change));
/** POST /employees/:id/job/take-back */
export const useTakeBackJobChange = (employeeId: string) => useJobMutation(({ from, version }: Opened & { from: string }) => server.takeBackJobChange(employeeId, from, version));
/** POST /employees/:id/joining-day */
export const useChangeJoiningDay = (employeeId: string) => useJobMutation((input: Opened & { day: string; reason: string }) => server.changeJoiningDay(employeeId, input));
/** POST /employees/:id/last-day */
export const useSetLastDay = (employeeId: string) => useJobMutation((entry: LastDayEntry) => server.setLastDay(employeeId, entry));
/** POST /employees/:id/last-day/take-back */
export const useTakeBackLastDay = (employeeId: string) => useJobMutation(({ version }: Opened & { reason: string }) => server.takeBackLastDay(employeeId, version));
