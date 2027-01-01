import type { LeaveRules, LeaveTypeFull, LeaveVersion } from '@/lib/hr/leave-types';

/** Leave types for tests: earned leave by the law, and a kind of the company's own. */
export const EARNED: LeaveRules = { credit: 'YEARLY', days: 12, afterMonths: 12, joining: 'ALL', carryOver: 45, halfDays: true, forWhom: [], onlyHr: false };
export const version = (patch: Partial<LeaveVersion> = {}): LeaveVersion => ({ ...EARNED, id: 'v1', validFrom: null, state: 'CURRENT', warnings: [], ...patch });
export const leaveType = (patch: Partial<LeaveTypeFull> = {}): LeaveTypeFull => ({
  id: 'other', kind: 'OTHER', name: 'Marriage leave', shortName: 'Marriage', archived: false, version: 3, people: 14, least: null, versions: [version()], ...patch,
});
