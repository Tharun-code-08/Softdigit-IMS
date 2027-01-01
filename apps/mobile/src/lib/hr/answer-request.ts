import type { HrApproval } from '@/lib/hr/approval-line';
import type { MonthDay, ResultLine } from '@/lib/hr/attendance-types';
import type { SeenDays } from '@/lib/hr/leave-types';
import type { PhoneStep } from '@/lib/hr/line-actions';
import { NOT_DONE } from '@/lib/hr/save-problem';

/** What is sent for an answer, and what came of it. */
export type AnswerRequest = { path: string; body?: object };

/**
 * A yes or no to a request or a check-in. `seen`: what the window of leave shows that it takes. When that is another number
 * by then, the server decides nothing.
 */
export function answerRequest(line: HrApproval, yes: boolean, { written, seen }: { written?: string; seen?: SeenDays } = {}): AnswerRequest {
  const { id, kind, punchId, permission } = line;
  if (kind === 'CHECK_IN') {
    // `undecided`: one that somebody else has decided meanwhile is refused, not decided again.
    return { path: '/attendance/punches/decide', body: { ids: [punchId], verdict: yes ? 'ACCEPTED' : 'REJECTED', undecided: true, reason: written } };
  }
  const decision = yes ? 'APPROVED' : 'REJECTED';
  if (kind === 'CORRECTION') return { path: '/hr-approvals/corrections/decide', body: { ids: [id], decision, comment: written } };
  const takes = permission ? { minutes: permission.minutes, unpaidMinutes: permission.unpaidMinutes } : seen;
  return { path: '/hr-approvals/requests/decide', body: { requests: [yes ? { id, seen: takes } : { id }], decision, comment: written } };
}

/** Confirms the automatic end of a day, with the time that was on screen. */
export const confirmEndRequest = ({ employeeId, date, day }: HrApproval): AnswerRequest => ({ path: '/attendance/ends/confirm', body: { days: [{ employeeId, date, time: day?.closedAt }] } });

export const phoneRequest = ({ employeeId, phone }: HrApproval, step: PhoneStep): AnswerRequest => ({
  path: `/staff-logins/${encodeURIComponent(employeeId)}/phones/${encodeURIComponent(phone?.id ?? '')}/${step}`,
});

/** `problem`: why not, null when it was done. `before` and `after`: only of a day that was corrected. */
export type Answered = { problem: string | null; before: MonthDay | null; after: MonthDay | null };
export const DONE: Answered = { problem: null, before: null, after: null };

/** An answer of the server is no promise that it was done: the line in it says so. */
export function answeredOf(answer: { results?: Partial<ResultLine>[] } | null | undefined): Answered {
  const line = answer?.results?.[0];
  if (!line?.ok) return { ...DONE, problem: line?.problem || NOT_DONE };
  return { problem: null, before: line.before ?? null, after: line.after ?? null };
}
