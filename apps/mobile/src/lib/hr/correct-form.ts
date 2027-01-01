import type { Change, HandResult, LeaveHalves } from '@/lib/hr/attendance-types';

/** Times or a result by hand. The website's features/hr/attendance/correct-form. */
export type CorrectForm = { kind: Change['kind']; /** HH:MM; empty: stays as it is. */ checkIn: string; checkOut: string; first: HandResult | ''; second: HandResult | ''; reason: string };

export const startForm = (kind: Change['kind']): CorrectForm => ({ kind, checkIn: '', checkOut: '', first: '', second: '', reason: '' });

export const RESULTS: { value: HandResult; label: string }[] = [
  { value: 'PRESENT', label: 'Present' }, { value: 'ABSENT', label: 'Absent' }, { value: 'UNPAID_LEAVE', label: 'Unpaid leave' },
];

/** The fields of the window as it stands, by the names the server has for them. */
export const fieldsOf = ({ kind }: Pick<CorrectForm, 'kind'>) => ['reason', ...(kind === 'TIMES' ? ['checkIn', 'checkOut'] : ['first', 'second'])];

type Leave = LeaveHalves | null | undefined;

/** What is sent. A half that is leave has no result by hand. Only for a form without problems. */
export function changeOf({ kind, checkIn, checkOut, first, second }: CorrectForm, leave?: Leave): Change {
  if (kind === 'RESULT') return { kind, ...(!leave?.first && { first: first as HandResult }), ...(!leave?.second && { second: second as HandResult }) };
  return { kind, ...(checkIn && { checkIn }), ...(checkOut && { checkOut }) };
}

/** Most days are the same all day, so the first choice fills in both. */
export const withFirstHalf = (form: CorrectForm, first: HandResult, leave?: Leave): CorrectForm => ({ ...form, first, ...(!form.second && !leave?.second && { second: first }) });

/** What is wrong before anything is sent, by field. A preview needs no reason. Whether the times fit the day is left to the server. */
export function correctProblems(form: CorrectForm, { saving, leave }: { saving: boolean; leave?: Leave }): Record<string, string> {
  const problems: Record<string, string> = {};
  if (form.kind === 'TIMES') {
    if (!form.checkIn && !form.checkOut) problems.checkIn = 'Enter at least one of the two times.';
  } else {
    if (!form.first && !leave?.first) problems.first = 'Choose a result.';
    if (!form.second && !leave?.second) problems.second = 'Choose a result.';
  }
  if (saving && !form.reason.trim()) problems.reason = 'Write why.';
  return problems;
}
