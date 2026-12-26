import type { Change, HandResult, LeaveHalves } from '@/hooks/use-attendance';
import type { Option } from '../ui/fields';
import { typedTime } from '../roster/shift-times';

/** The server's own limit for one save. */
export const MOST_DAYS = 200;

export type CorrectForm = { kind: Change['kind']; checkIn: string; checkOut: string; first: HandResult | ''; second: HandResult | ''; reason: string };

export const startForm = (kind: Change['kind']): CorrectForm => ({ kind, checkIn: '', checkOut: '', first: '', second: '', reason: '' });

export const RESULTS: (Option & { value: HandResult })[] = [
  { value: 'PRESENT', label: 'Present' }, { value: 'ABSENT', label: 'Absent' }, { value: 'UNPAID_LEAVE', label: 'Unpaid leave' },
];

/** The fields of the window as it stands, by the names the server has for them. */
export const fieldsOf = ({ kind }: CorrectForm) => ['reason', ...(kind === 'TIMES' ? ['checkIn', 'checkOut'] : ['first', 'second'])];

type Leave = LeaveHalves | null | undefined;

/** What is sent. A time that is left empty stays as it is, and a half that is leave has no result by hand. Only for a form without problems. */
export function changeOf({ kind, checkIn, checkOut, first, second }: CorrectForm, leave?: Leave): Change {
  if (kind === 'RESULT') return { kind, ...(!leave?.first && { first: first as HandResult }), ...(!leave?.second && { second: second as HandResult }) };
  const [from, to] = [typedTime(checkIn), typedTime(checkOut)];
  return { kind, ...(from && { checkIn: from }), ...(to && { checkOut: to }) };
}

/** What is wrong before anything is sent, by field. A preview needs no reason. Whether the times fit the day is left to the server. */
export function correctProblems(form: CorrectForm, { saving, leave }: { saving: boolean; leave?: Leave }): Record<string, string> {
  const problems: Record<string, string> = {};
  if (form.kind === 'TIMES') {
    if (!form.checkIn.trim() && !form.checkOut.trim()) problems.checkIn = 'Enter at least one of the two times.';
    if (form.checkIn.trim() && !typedTime(form.checkIn)) problems.checkIn = 'Enter a time like 09:00.';
    if (form.checkOut.trim() && !typedTime(form.checkOut)) problems.checkOut = 'Enter a time like 18:00.';
  } else {
    if (!form.first && !leave?.first) problems.first = 'Choose a result.';
    if (!form.second && !leave?.second) problems.second = 'Choose a result.';
  }
  if (saving && !form.reason.trim()) problems.reason = 'Write why.';
  return problems;
}
