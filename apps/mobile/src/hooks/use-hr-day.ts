import { useQuery } from '@tanstack/react-query';
import { api } from '@/api/client';
import { unwrapData } from '@/lib/envelope';
import { describeError, NO_SIGNAL_WORDS, NotSentError } from '@/lib/errors';
import type { DayRef, OpenedPunch, PersonDay } from '@/lib/hr/attendance-types';
import { hrKeys } from '@/lib/hr/hr-keys';
import type { LeaveDetail } from '@/lib/hr/leave-types';
import type { PermissionDetail } from '@/lib/hr/permission-types';
import { isOnline } from '@/lib/network';

/** The pages of HR that are about one person: a day, a request for leave, and one for permission. */

/** Older than this, a page is read again whenever it or the app comes to the front. */
const FRESH_FOR = 5_000;

/** One day of one person, and what whoever asks may do about it. */
export function useHrPersonDay({ employeeId, date }: DayRef) {
  return useQuery({
    queryKey: hrKeys.personDay(employeeId, date),
    staleTime: FRESH_FOR,
    queryFn: async () => unwrapData<PersonDay>((await api.get(`/attendance/people/${encodeURIComponent(employeeId)}/${encodeURIComponent(date)}`)).data),
  });
}

const readLeave = async (id: string) => unwrapData<LeaveDetail>((await api.get(`/hr-leave/requests/${encodeURIComponent(id)}`)).data);

/** One request for leave with what it takes now, read anew each time its page or its window opens. */
export function useHrLeaveRequest(id: string) {
  return useQuery({ queryKey: hrKeys.leaveRequest(id), staleTime: 0, queryFn: () => readLeave(id) });
}
/** Which state of a leave is about to be changed: for a page that shows the day and not the leave. */
export async function readLeaveVersion(id: string): Promise<number> {
  try {
    return (await readLeave(id)).version;
  } catch (error) {
    // The change itself was not sent yet, so nobody has to wonder whether it was saved.
    throw new NotSentError(describeError(error).message);
  }
}

export function useHrPermissionRequest(id: string) {
  return useQuery({
    queryKey: hrKeys.permissionRequest(id),
    staleTime: 0,
    queryFn: async () => unwrapData<PermissionDetail>((await api.get(`/hr-permission/${encodeURIComponent(id)}`)).data),
  });
}

/** The server takes up to half a minute to get a photo out of its store. */
const PHOTO_MS = 45_000;

/**
 * The photo and the map point of one check-in, only when somebody presses the button: the server writes down each time. They
 * stay with whoever asked, never among the answers that are kept.
 */
export async function openHrPunch(id: string): Promise<OpenedPunch> {
  if (!isOnline()) throw new NotSentError(NO_SIGNAL_WORDS);
  return unwrapData<OpenedPunch>((await api.post(`/attendance/punches/${encodeURIComponent(id)}/open`, {}, { timeout: PHOTO_MS })).data);
}
