import type { HrApprovalKind } from '@/lib/hr/approval-counts';
import type { AskedCorrection, Day, DayLeave, ExtraTime, HolidayWork, Person } from '@/lib/hr/attendance-types';
import type { Decider, LeaveCount, LeavePart } from '@/lib/hr/leave-types';

/** `days`: what it takes now. */
export type AskedLeave = Pick<LeaveCount, 'days' | 'unpaidDays'> & { type: DayLeave['type']; from: string; to: string; part: LeavePart; reason: string };
/** The same of permission, in minutes. */
export type AskedPermission = { date: string; from: string; to: string; minutes: number; unpaidMinutes: number; reason: string };

/** One line of what waits for HR, as the server sends it (the website's hooks/use-hr-approvals). */
export type HrApproval = Person & {
  id: string;
  /** A newer server can send a kind that this build has no words for. */
  kind: HrApprovalKind;
  /** Null for a phone and for NOTICE. Of LEAVE the first day. */
  date: string | null;
  since: string;
  /** The person signed in cannot decide about it, only the Owner can. */
  onlyOwner: boolean;
  /** Why it is decided by itself. TOO_OLD: a request that can only be rejected. MONTH_CLOSED: the same until the month is open again. */
  alone: 'TWO_TIMES' | 'FORGOTTEN_OFTEN' | 'TOO_OLD' | 'MONTH_CLOSED' | null;
  /** CHECK_OUT: which forgotten check-out of the month it is. */
  forgotten: number;
  /** Null for LEAVE, for a phone, for NOTICE, and for a day that is too old. */
  day: Day | null;
  /** CHECK_IN: which one of the day. */
  punchId: string | null;
  request: AskedCorrection | null;
  /** LEAVE. `noticeUntil`: the last working day, while the person is in their notice period. */
  leave: (AskedLeave & Pick<LeaveCount, 'balance'> & { noticeUntil: string | null }) | null;
  /** PERMISSION. `used`: how many of the month there are already. Null once somebody has decided about it. */
  permission: (AskedPermission & { used: number; perMonth: number; noticeUntil: string | null }) | null;
  /** CORRECTION, LEAVE and PERMISSION: who has it. */
  waitingFor: Decider | null;
  /** `old`: the phone in use until now, which a yes signs out. A name is null when the app did not tell it. */
  phone: { id: string; name: string | null; firstSeenAt: string; old: { name: string | null } | null } | null;
  extra: ExtraTime | null;
  holidayWork: HolidayWork | null;
};

/** The privacy notice has the id of the person, so the id alone does not tell two lines apart. */
export const lineKey = ({ kind, id }: Pick<HrApproval, 'kind' | 'id'>) => `${kind} ${id}`;

/** `shopId`: a shop, or NO_SHOP. `forOwner`: only what nobody but the Owner can decide. */
export type HrApprovalsAsked = { kind?: HrApprovalKind; shopId?: string; forOwner?: boolean };

/** People without a shop. */
export const NO_SHOP = 'none';
