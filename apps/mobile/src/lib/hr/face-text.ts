import type { HrRequest } from '@/lib/hr/answer-request';
import type { StatusName } from '@/lib/hr/status-words';

/** The face check of one person, as the website's hooks/use-hr-faces and features/hr/employees/FaceCard have it. */

/** ASK: no picture yet. REFUSED: they do not want it. WAITS_FOR_HR: in use, and nobody in HR has confirmed it. AGAIN: HR asked for a new one. */
export type FaceState = 'ASK' | 'REFUSED' | 'WAITS_FOR_HR' | 'REGISTERED' | 'AGAIN';
export type FaceToConfirm = { employeeId: string; name: string; employeeCode: string; registeredAt: string };
export type PersonFace = {
  /** Null: this person is not asked. */
  state: FaceState | null;
  /** YYYY-MM-DD, from which the photos are compared. */
  from: string | null;
  picture: { id: string; registeredAt: string; confirmedAt: string | null; confirmedBy: string | null } | null;
  /** When HR confirmed an earlier picture, which is gone. */
  confirmedBefore: string | null;
  /** The own picture, and that of the Owner, are for the Owner alone. */
  mayDecide: boolean;
};
/** The picture is a JPEG as base64. */
export type OpenedFace = { id: string; photo: string };

export const FACE_STATES: Record<FaceState, { status: StatusName; text: string }> = {
  ASK: { status: 'face-asked', text: 'The app asks this person to register their face.' },
  REFUSED: { status: 'face-refused', text: 'Refused: HR marks the days.' },
  WAITS_FOR_HR: { status: 'face-waits', text: 'A face is registered and in use. Look at it once, and confirm that it is this person.' },
  REGISTERED: { status: 'face-registered', text: 'The photo of each check-in is compared with the registered picture.' },
  AGAIN: { status: 'face-again', text: 'The app asks this person to register their face again.' },
};
export const FACE_WORDS = {
  title: 'Face check',
  notAsked: 'This person is not asked for a face check now.',
  notTheFirst: 'This is not the first picture',
  notForYou: 'You cannot look at this picture or decide about it.',
  somebodyElse: 'If this is somebody else, close this window and choose “Register again”.',
  opened: 'The server recorded that you opened this.',
  again: [
    'The picture is deleted, and the app asks for a new one. Until then each check-in has the mark “Face not registered”. If your company holds back, it counts only once you accept it.',
    'Check-ins that were compared with the old picture stay as they are. You can look at them on Selfie check.',
  ],
} as const;
/** `confirmed`: when HR confirmed the earlier picture. */
export const notTheFirstText = (confirmed: string) => `HR confirmed an earlier one on ${confirmed}, which is gone. Look closely whether this is the same person.`;

const facePath = (employeeId: string) => `/attendance/faces/${encodeURIComponent(employeeId)}`;
/** `id`: of the picture that was looked at. When it is another one by then, the server does nothing. */
export const confirmFaceRequest = (employeeId: string, id: string): HrRequest => ({ path: `${facePath(employeeId)}/confirm`, body: { id }, isOne: true });
export const faceAgainRequest = (employeeId: string, id: string, reason: string): HrRequest => ({ path: `${facePath(employeeId)}/again`, body: { id, reason }, isOne: true });
