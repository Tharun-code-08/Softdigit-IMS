import { HrNotificationTopic } from '@prisma/client';
import type { NoticeKind } from './my-notices';

/** The switches in the settings of the HR app, in their order. */
export const TOPICS = Object.values(HrNotificationTopic);

/**
 * Which switch can keep a notice from the phone. Null: no switch does, because the person has to act, lost something, or
 * could be in danger. A switch is only about the phone making itself heard: the list in the app always shows every notice.
 */
export const TOPIC_OF: Record<NoticeKind, HrNotificationTopic | null> = {
  APPROVED: 'APPROVALS',
  LEAVE_APPROVED: 'APPROVALS',
  PERMISSION_APPROVED: 'APPROVALS',
  REQUEST_MOVED: 'APPROVALS',
  TEAM_DECIDED: 'APPROVALS',
  CHECKED_IN_LATE: 'ATTENDANCE',
  CHECK_IN_ACCEPTED: 'ATTENDANCE',
  LEAVE_BALANCE: 'GENERAL',
  CHECK_IN_RULE: 'GENERAL',
  WORK: 'GENERAL',

  REJECTED: null,
  LEAVE_REJECTED: null,
  PERMISSION_REJECTED: null,
  TEAM_REQUEST: null,
  TEAM_REMINDER: null,
  LEAVE_BY_HR: null,
  LEAVE_COUNTED_AGAIN: null,
  PERMISSION_BY_HR: null,
  PERMISSION_COUNTED_AGAIN: null,
  DAY_CHANGED: null,
  CHECK_IN_REJECTED: null,
  DAY_CLOSED: null,
  DAY_NOT_COMPLETE: null,
  MARKED_ABSENT: null,
  SHIFT_CHANGED: null,
  LAST_DAY: null,
  BANK_ACCOUNT: null,
  NEW_NUMBER: null,
  SIGN_IN_CODE: null,
  NEW_PHONE: null,
  PHONE_APPROVED: null,
};

/** Whether the phone may tell of it. `silent`: the switches that are off. */
export function isHeard(kind: NoticeKind, silent: ReadonlySet<HrNotificationTopic>): boolean {
  const topic = TOPIC_OF[kind];
  return topic === null || !silent.has(topic);
}
