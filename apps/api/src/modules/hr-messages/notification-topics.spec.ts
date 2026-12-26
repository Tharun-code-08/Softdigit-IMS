import { NOTICE_KINDS } from './my-notices';
import { isHeard, TOPIC_OF, TOPICS } from './notification-topics';

describe('which notices a switch keeps from the phone', () => {
  const allOff = new Set(TOPICS);

  it('knows every kind of notice, and no other', () => {
    expect(Object.keys(TOPIC_OF).sort()).toEqual([...NOTICE_KINDS].sort());
  });

  it('a refusal, a request that waits, a change by HR and anything about the login always reach the person', () => {
    const always = [
      'REJECTED', 'LEAVE_REJECTED', 'PERMISSION_REJECTED', 'CHECK_IN_REJECTED', 'TEAM_REQUEST', 'TEAM_REMINDER', 'LEAVE_BY_HR', 'LEAVE_COUNTED_AGAIN',
      'PERMISSION_BY_HR', 'PERMISSION_COUNTED_AGAIN', 'DAY_CHANGED', 'DAY_CLOSED', 'DAY_NOT_COMPLETE', 'SHIFT_CHANGED', 'MARKED_ABSENT', 'LAST_DAY', 'BANK_ACCOUNT', 'NEW_NUMBER', 'SIGN_IN_CODE', 'NEW_PHONE', 'PHONE_APPROVED',
    ] as const;
    expect(always.filter((kind) => !isHeard(kind, allOff))).toEqual([]);
  });

  it('a switch is about its own notices only', () => {
    expect(isHeard('LEAVE_APPROVED', new Set(['APPROVALS'] as const))).toBe(false);
    expect(isHeard('LEAVE_APPROVED', new Set(['ATTENDANCE', 'PAYSLIPS', 'GENERAL'] as const))).toBe(true);
    expect(NOTICE_KINDS.filter((kind) => !isHeard(kind, new Set()))).toEqual([]);
  });
});
