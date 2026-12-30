import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { api } from '@/api/client';
import { apiData } from '@/lib/api-data';
import { refusalCode } from './use-hr-settings';

/** ASK: no picture yet. REFUSED: they do not want it. WAITS_FOR_HR: in use, and nobody in HR has confirmed it. AGAIN: HR asked for a new one. */
export type FaceState = 'ASK' | 'REFUSED' | 'WAITS_FOR_HR' | 'REGISTERED' | 'AGAIN';
export type FaceToConfirm = { employeeId: string; name: string; employeeCode: string; registeredAt: string };
export type PersonFace = {
  /** Null: this person is not asked. */
  state: FaceState | null;
  /** YYYY-MM-DD, from which the photos are compared. */
  from: string | null;
  answeredAt: string | null;
  picture: { id: string; registeredAt: string; confirmedAt: string | null; confirmedBy: string | null } | null;
  /** When HR confirmed an earlier picture, which is gone. */
  confirmedBefore: string | null;
  /** The own picture, and that of the Owner, are for the Owner alone. */
  mayDecide: boolean;
};
export type OpenedFace = { id: string; photo: string };

const KEY = ['hr-faces'] as const;

/** Null while SoftDigit has not switched the face check on for the company. */
async function orOff<T>(url: string): Promise<T | null> {
  try {
    return apiData(await api.get(url)) as T;
  } catch (error: unknown) {
    if (refusalCode(error) === 'NOT_SWITCHED_ON') return null;
    throw error;
  }
}

/** The registrations that this person can confirm. */
export const useFacesToConfirm = () => useQuery({ queryKey: [...KEY, 'to-confirm'], queryFn: () => orOff<FaceToConfirm[]>('/attendance/faces') });

export const usePersonFace = (employeeId: string) => useQuery({ queryKey: [...KEY, employeeId], queryFn: () => orOff<PersonFace>(`/attendance/faces/${encodeURIComponent(employeeId)}`) });

/** The registered picture, on request only: the server records each time. Never kept in the query cache. */
export async function openFace(employeeId: string): Promise<OpenedFace> {
  return apiData(await api.post(`/attendance/faces/${encodeURIComponent(employeeId)}/open`)) as OpenedFace;
}

/** Also after a refusal: then somebody else has often decided. */
function useFaceMutation<Input>(mutationFn: (input: Input) => Promise<void>) {
  const qc = useQueryClient();
  return useMutation({
    mutationFn,
    onSettled: () => {
      void qc.invalidateQueries({ queryKey: KEY });
      void qc.invalidateQueries({ queryKey: ['hr-history'] });
    },
  });
}

/** `id`: of the picture that was looked at. */
export const useConfirmFace = (employeeId: string) =>
  useFaceMutation(async (id: string) => { await api.post(`/attendance/faces/${encodeURIComponent(employeeId)}/confirm`, { id }); });
export const useAskFaceAgain = (employeeId: string) =>
  useFaceMutation(async (input: { id: string; reason: string }) => { await api.post(`/attendance/faces/${encodeURIComponent(employeeId)}/again`, input); });
