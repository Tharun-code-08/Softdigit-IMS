import type { PlacedRow, Punch } from '@/lib/hr/attendance-types';
import { timeOn } from '@/lib/hr/clock';

/** The check-ins of one day that have a photo. The website's features/hr/attendance/SelfieCheckPage. */

export const SHOW = { in: 'Check-in', out: 'Check-out', look: 'To look at' } as const;
export type Show = keyof typeof SHOW;
/** Registered faces, of no day. */
export const FACES = 'faces';
export const SELFIE_SHOWS = ['in', 'out', 'look', FACES] as const;

export type Selfie = { row: PlacedRow; punch: Punch };
/** Everybody's, by name. What has never had a photo is left out. */
export const selfiesOf = (rows: readonly PlacedRow[]): Selfie[] => rows.flatMap((row) => row.day.punches.filter(({ photo }) => photo !== 'NONE').map((punch) => ({ row, punch })));
export const inShow = ({ punch }: Pick<Selfie, 'punch'>, show: Show): boolean => (show === 'look' ? punch.state === 'TO_CHECK' || punch.state === 'REFUSED' : punch.kind === (show === 'in' ? 'IN' : 'OUT'));
/** "In 08:58" */
export const selfieTime = ({ row, punch }: Selfie): string => `${punch.kind === 'IN' ? 'In' : 'Out'} ${timeOn(row.day.date, punch.time)}`;

export const SELFIE_WORDS = {
  about: 'Check-in and check-out selfies for one day, for HR and the Owner. Each is deleted 6 months after it was taken.',
  whoAsks: 'Who can see this',
  nothing: { title: 'No selfies to show', message: 'The app sent none of this kind for this day, or they are more than 6 months old.' },
  noFaces: { title: 'No faces to confirm', message: 'When somebody registers their face in the app, they stand here until you confirm that it is this person.' },
  faces: 'Faces to confirm',
} as const;
/** In other words than on the website, which calls the HR app of the staff "the phone app": this one is a phone app too. */
export const RECORDED = 'A selfie opens only with “View”, and each time is recorded. It is never shown in the HR app of the staff, and never to managers.';

export const WHO_TITLE = 'Who can see selfies';
const WITHOUT_FACES = 'A person looks at them. The system does not recognise faces.';
const WITH_FACES = 'The photo of a check-in is compared with the registered picture of the person, once your company has set it so. HR decides when they do not match.';
export const WHO_WORDS: readonly string[] = [WITHOUT_FACES, WITH_FACES];
/** `hasFaces`: the company has the face check. Undefined: that is not known, and nothing is said about it. */
export const whoSees = (hasFaces: boolean | undefined): string[] => [
  'Only HR and the Owner can open this page. Selfies are never shown in the HR app of the staff, and never to managers.',
  [hasFaces === undefined ? '' : hasFaces ? WITH_FACES : WITHOUT_FACES, 'Each selfie is deleted 6 months after it was taken.'].filter(Boolean).join(' '),
];
