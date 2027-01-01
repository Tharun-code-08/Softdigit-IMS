import { useQuery } from '@tanstack/react-query';
import { api } from '@/api/client';
import { unwrapData } from '@/lib/envelope';
import { describeError, NO_SIGNAL_WORDS, NotSentError } from '@/lib/errors';
import type { PersonCheckInRules } from '@/lib/hr/check-in-text';
import type { FaceToConfirm, OpenedFace, PersonFace } from '@/lib/hr/face-text';
import { hrKeys } from '@/lib/hr/hr-keys';
import { isOnline } from '@/lib/network';

/** How a person checks in, and how they stand with the face check. */

const FRESH_FOR = 5_000;

/** What holds today, and what comes. `enabled`: only once it is known that the company has attendance. */
export function useHrCheckInRules(employeeId: string, enabled: boolean) {
  return useQuery({
    queryKey: hrKeys.checkInWay(employeeId),
    enabled,
    staleTime: FRESH_FOR,
    queryFn: async () => unwrapData<PersonCheckInRules>((await api.get(`/check-in-rules/${encodeURIComponent(employeeId)}`)).data),
  });
}

/** Null while the company does not have the face check. Not lib/hr/switched-off: a person who is not there is no answer about the company. */
async function orOff<T>(path: string): Promise<T | null> {
  try {
    return unwrapData<T>((await api.get(path)).data);
  } catch (error) {
    if (describeError(error).code === 'NOT_SWITCHED_ON') return null;
    throw error;
  }
}
const facePath = (employeeId: string) => `/attendance/faces/${encodeURIComponent(employeeId)}`;

/** The registered faces that this person can confirm, without the pictures. */
export function useHrFacesToConfirm(enabled: boolean) {
  return useQuery({ queryKey: hrKeys.facesToConfirm, enabled, staleTime: FRESH_FOR, queryFn: () => orOff<FaceToConfirm[]>('/attendance/faces') });
}
export function useHrPersonFace(employeeId: string, enabled: boolean) {
  return useQuery({ queryKey: hrKeys.face(employeeId), enabled, staleTime: FRESH_FOR, queryFn: () => orOff<PersonFace>(facePath(employeeId)) });
}

/** The server takes up to half a minute to get a picture out of its store. */
const PICTURE_MS = 45_000;
/** The registered picture, only when somebody presses the button: the server writes down each time. Never among the answers that are kept. */
export async function openHrFace(employeeId: string): Promise<OpenedFace> {
  if (!isOnline()) throw new NotSentError(NO_SIGNAL_WORDS);
  return unwrapData<OpenedFace>((await api.post(`${facePath(employeeId)}/open`, {}, { timeout: PICTURE_MS })).data);
}
