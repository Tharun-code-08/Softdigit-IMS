import type { HrApprovalKind } from '@/lib/hr/approval-counts';
import type { HrApproval } from '@/lib/hr/approval-line';
import { answeredOf, confirmEnds, decideRequest, type Answered, type HrRequest } from '@/lib/hr/answer-request';
import { confirmExtraRequest } from '@/lib/hr/day-requests';
import { punchOf } from '@/lib/hr/approval-text';

/** Deciding many lines at once, always one kind at a time. The website's approvals/WaitingList and AnswerDialog. */

/** The server takes no more in one go. */
export const MOST_TOGETHER = 200;
/** The server works through the lines one after the other. */
const MANY_MS = 120_000;

/** `no`: a no to many is possible too. */
type Together = { yes: string; no: boolean };
const TOGETHER: Partial<Record<HrApprovalKind, Together>> = {
  CORRECTION: { yes: 'Approve', no: true },
  LEAVE: { yes: 'Approve', no: true },
  PERMISSION: { yes: 'Approve', no: true },
  CHECK_IN: { yes: 'Accept', no: true },
  CHECK_OUT: { yes: 'Confirm', no: false },
  EXTRA_TIME: { yes: 'Confirm', no: false },
};
export const togetherOf = (kind: HrApprovalKind | undefined): Together | null => (kind && TOGETHER[kind]) ?? null;

/** Whether a line can go with others: not one that is decided by itself, and only with all that is sent about it. */
export function canGoTogether(line: HrApproval): boolean {
  const { kind, alone, onlyOwner, date, day, leave, permission, extra } = line;
  if (alone !== null || onlyOwner || !togetherOf(kind)) return false;
  // Nobody says yes to leave or permission before they see what it takes.
  if (kind === 'LEAVE') return leave !== null;
  if (kind === 'PERMISSION') return permission !== null;
  if (kind === 'CHECK_IN') return punchOf(line) !== undefined;
  if (kind === 'CHECK_OUT') return date !== null && Boolean(day?.closedAt);
  return kind !== 'EXTRA_TIME' || extra !== null;
}

/** One request for all of them, each with what was on screen. Only for lines of one kind that can go together. */
export function manyRequest(lines: readonly HrApproval[], yes: boolean, written?: string): HrRequest {
  return { ...requestFor(lines, yes, written), timeoutMs: MANY_MS };
}

function requestFor(lines: readonly HrApproval[], yes: boolean, written?: string): HrRequest {
  const kind = lines[0]?.kind;
  const decision = yes ? 'APPROVED' : 'REJECTED';
  if (kind === 'CORRECTION') return { path: '/hr-approvals/corrections/decide', body: { ids: lines.map(({ id }) => id), decision, comment: written } };
  if (kind === 'CHECK_IN') return decideRequest(lines.map(({ punchId }) => punchId ?? ''), yes, { undecided: true, reason: written });
  if (kind === 'CHECK_OUT') return confirmEnds(lines.map(({ employeeId, date, day }) => ({ employeeId, date: date ?? '', time: day?.closedAt ?? '' })));
  if (kind === 'EXTRA_TIME') {
    const items = lines.flatMap(({ employeeId, extra }) => (extra ? [{ employeeId, extra, minutes: extra.found }] : []));
    return confirmExtraRequest(items);
  }
  const requests = lines.map(({ id, leave, permission }) => {
    if (!yes) return { id };
    if (leave) return { id, seen: { days: leave.days, unpaidDays: leave.unpaidDays } };
    return { id, seen: permission ? { minutes: permission.minutes, unpaidMinutes: permission.unpaidMinutes } : undefined };
  });
  return { path: '/hr-approvals/requests/decide', body: { requests, decision, comment: written } };
}

export type LineAnswered = Answered & { line: HrApproval };
/** What became of each line. The server answers in the order they were sent. */
export const manyAnswered = (lines: readonly HrApproval[], answer: unknown): LineAnswered[] =>
  lines.map((line, index) => ({ line, ...answeredOf(answer as Parameters<typeof answeredOf>[0], index) }));
