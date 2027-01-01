import type { HrApproval } from '@/lib/hr/approval-line';
import type { MonthDay, ResultLine } from '@/lib/hr/attendance-types';
import type { SeenDays } from '@/lib/hr/leave-types';
import type { PhoneStep } from '@/lib/hr/line-actions';
import { NOT_DONE } from '@/lib/hr/save-problem';

/** What is sent to change something in HR, and what came of it. */
export type HrRequest = {
  /** Left out: POST. */
  method?: 'DELETE' | 'PATCH' | 'PUT';
  path: string;
  /** With a file it is the form that lib/hr/pick-file makes. */
  body?: object;
  params?: object;
  /** The server answers for all of it at once, without a line for each. */
  isOne?: true;
  /** Nothing is changed: the server only says what would come of it. */
  preview?: true;
  /** For many lines: the server takes longer than for one. */
  timeoutMs?: number;
};

/** What an answer needs of a line. The pages of leave and permission have no more than this. */
export type AnswerLine = Pick<HrApproval, 'id' | 'kind' | 'punchId' | 'permission'>;

/**
 * A yes or no to a request or a check-in. `seen`: what the window of leave shows that it takes. When that is another number
 * by then, the server decides nothing.
 */
export function answerRequest(line: AnswerLine, yes: boolean, { written, seen }: { written?: string; seen?: SeenDays } = {}): HrRequest {
  const { id, kind, punchId, permission } = line;
  // `undecided`: one that somebody else has decided meanwhile is refused, not decided again.
  if (kind === 'CHECK_IN') return decideRequest([punchId ?? ''], yes, { undecided: true, reason: written });
  const decision = yes ? 'APPROVED' : 'REJECTED';
  if (kind === 'CORRECTION') return { path: '/hr-approvals/corrections/decide', body: { ids: [id], decision, comment: written } };
  const takes = permission ? { minutes: permission.minutes, unpaidMinutes: permission.unpaidMinutes } : seen;
  return { path: '/hr-approvals/requests/decide', body: { requests: [yes ? { id, seen: takes } : { id }], decision, comment: written } };
}

/** `undecided`: nobody had decided about them on screen. One that has a decision by now is then refused. */
export const decideRequest = (ids: string[], yes: boolean, { undecided, reason }: { undecided: boolean; reason?: string }): HrRequest => ({
  path: '/attendance/punches/decide', body: { ids, verdict: yes ? 'ACCEPTED' : 'REJECTED', undecided, reason },
});

/** Confirms the automatic end of days, each with the time that was on screen. */
export const confirmEnds = (days: { employeeId: string; date: string; time: string }[]): HrRequest => ({ path: '/attendance/ends/confirm', body: { days } });

export const confirmEndRequest = ({ employeeId, date, day }: HrApproval): HrRequest => confirmEnds([{ employeeId, date: date ?? '', time: day?.closedAt ?? '' }]);

export const phoneRequest = ({ employeeId, phone }: HrApproval, step: PhoneStep): HrRequest => ({
  path: `/staff-logins/${encodeURIComponent(employeeId)}/phones/${encodeURIComponent(phone?.id ?? '')}/${step}`, isOne: true,
});

/** `problem`: why not, null when it was done. `before` and `after`: only of a day that was corrected. */
export type Answered = { problem: string | null; before: MonthDay | null; after: MonthDay | null };
export const DONE: Answered = { problem: null, before: null, after: null };

type Answer = { results?: Partial<ResultLine>[] } | null | undefined;

/** An answer of the server is no promise that it was done: the line in it says so. `index`: of many, in the order they were sent. */
export function answeredOf(answer: Answer, index = 0): Answered {
  const line = answer?.results?.[index];
  if (!line?.ok) return { ...DONE, problem: line?.problem || NOT_DONE };
  return { problem: null, before: line.before ?? null, after: line.after ?? null };
}

/** The same for any request of HR. */
export const outcomeOf = ({ isOne }: HrRequest, answer: unknown): Answered => (isOne ? DONE : answeredOf(answer as Answer));
