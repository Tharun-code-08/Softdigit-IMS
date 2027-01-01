/**
 * The names under which HR answers are kept in memory. Everything about staff stands below `hr`, so that one call takes
 * all of it away (hr-data.ts), and none of it is written to the phone (lib/persisted-keys).
 */
const HR = ['hr'] as const;
/** As on the website: whatever changes a day, a phone or the roster reads the approvals again with it. */
const ATTENDANCE = [...HR, 'attendance'] as const;
const APPROVALS = [...ATTENDANCE, 'approvals'] as const;
const APPROVAL_LISTS = [...APPROVALS, 'list'] as const;
const LEAVE = [...HR, 'leave'] as const;

export const hrKeys = {
  all: HR,
  /** Whether the company has switched on a part of HR. */
  available: (part: 'attendance' | 'leave') => [...HR, 'available', part] as const,
  /** The shops of the company, and which settings it has. */
  shops: [...HR, 'shops'] as const,
  settings: [...HR, 'settings'] as const,
  attendance: ATTENDANCE,
  approvals: APPROVALS,
  approvalCounts: (shopId = '', forOwner = false) => [...APPROVALS, 'counts', shopId, forOwner] as const,
  approvalLists: APPROVAL_LISTS,
  approvalList: ({ kind = '', shopId = '', forOwner = false }: { kind?: string; shopId?: string; forOwner?: boolean }) => [...APPROVAL_LISTS, kind, shopId, forOwner] as const,
  leave: LEAVE,
  leaveRequest: (id: string) => [...LEAVE, 'request', id] as const,
};

/** How the door stands. Not below `hr`: a door that closes takes the data away, and has to remember why it closed. */
export const hrAccessKeys = {
  all: ['hr-access'] as const,
  /** `identity`: hrIdentity (who.ts). */
  of: (identity: string) => [...hrAccessKeys.all, identity] as const,
};
