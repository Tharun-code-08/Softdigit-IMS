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
const PERMISSION = [...HR, 'permission'] as const;
const HISTORY = [...HR, 'history'] as const;
const EMPLOYEES = [...HR, 'employees'] as const;

export const hrKeys = {
  all: HR,
  /** Whether the company has switched on a part of HR. */
  available: (part: 'attendance' | 'leave') => [...HR, 'available', part] as const,
  /** The shops with attendance and their rules, and which settings the company has. */
  shops: [...HR, 'shops'] as const,
  settings: [...HR, 'settings'] as const,
  home: [...HR, 'home'] as const,
  setupList: [...HR, 'setup-list'] as const,
  /** How many changes of pay and accounts wait for the Owner. */
  payChanges: [...HR, 'pay-changes'] as const,
  history: ({ employeeId = '', kind = '', from = '', to = '' }: { employeeId?: string; kind?: string; from?: string; to?: string }) => [...HISTORY, employeeId, kind, from, to] as const,
  /** The change history with any filter: nearly every change adds a line to it. */
  histories: HISTORY,
  /** Staff records, and the lists made of them: the people and the shops to choose from. */
  employees: EMPLOYEES,
  peopleToChoose: ({ search = '', state = 'active' }: { search?: string; state?: string }) => [...EMPLOYEES, 'choose', state, search] as const,
  employeeShops: [...EMPLOYEES, 'shops'] as const,
  /** The logins of the staff in the HR app, and their phones. */
  logins: [...HR, 'logins'] as const,
  /** Shifts, holidays and who works when. */
  roster: [...HR, 'roster'] as const,
  /** The months that are closed, and what is open in them. */
  months: [...HR, 'months'] as const,
  payroll: [...HR, 'payroll'] as const,
  attendance: ATTENDANCE,
  /** How many people are in now, for HR home. */
  today: [...ATTENDANCE, 'today'] as const,
  /** One day of one person. */
  personDay: (employeeId: string, date: string) => [...ATTENDANCE, 'person', employeeId, date] as const,
  approvals: APPROVALS,
  approvalCounts: (shopId = '', forOwner = false) => [...APPROVALS, 'counts', shopId, forOwner] as const,
  approvalLists: APPROVAL_LISTS,
  approvalList: ({ tab = 'WAITING', kind = '', shopId = '', forOwner = false }: { tab?: string; kind?: string; shopId?: string; forOwner?: boolean }) => [...APPROVAL_LISTS, tab, kind, shopId, forOwner] as const,
  leave: LEAVE,
  leaveRequest: (id: string) => [...LEAVE, 'request', id] as const,
  leaveTypes: [...LEAVE, 'types'] as const,
  leaveRequests: ({ status = '', typeId = '', shopId = '', employeeId = '', search = '' }: { status?: string; typeId?: string; shopId?: string; employeeId?: string; search?: string }) => [...LEAVE, 'requests', status, typeId, shopId, employeeId, search] as const,
  leaveCalendar: (month: string, shopId = '') => [...LEAVE, 'calendar', month, shopId] as const,
  leaveAway: (date: string, shopId = '') => [...LEAVE, 'away', date, shopId] as const,
  leaveBalances: ({ shopId = '', search = '' }: { shopId?: string; search?: string }) => [...LEAVE, 'balances', shopId, search] as const,
  /** What one person has left. Without a year that of today. */
  personLeave: (employeeId: string, year = '') => [...LEAVE, 'person', employeeId, year] as const,
  permission: PERMISSION,
  permissionRequest: (id: string) => [...PERMISSION, 'request', id] as const,
  permissionMonth: (month: string, shopId = '') => [...PERMISSION, 'month', month, shopId] as const,
  /** The leave years that are over, and what comes over from one of them. */
  leaveYears: [...LEAVE, 'years'] as const,
  leaveYear: (year: number, typeId = '') => [...LEAVE, 'years', year, typeId] as const,
  /** Month close: the months, what is open in one, and the people of a closed one. */
  monthList: [...HR, 'months', 'list'] as const,
  monthOpen: ({ month, kind = '', shopId = '' }: { month: string; kind?: string; shopId?: string }) => [...HR, 'months', 'open', month, kind, shopId] as const,
  monthPeople: (month: string, shopId = '') => [...HR, 'months', 'people', month, shopId] as const,
  /** The privacy notice: whether the company has it, its versions, and who has read it. */
  notice: [...HR, 'notice'] as const,
  noticeAvailable: [...HR, 'notice', 'available'] as const,
  noticeVersions: [...HR, 'notice', 'versions'] as const,
  noticePeople: ({ state = '', search = '' }: { state?: string; search?: string }) => [...HR, 'notice', 'people', state, search] as const,
};

/** How the door stands. Not below `hr`: a door that closes takes the data away, and has to remember why it closed. */
export const hrAccessKeys = {
  all: ['hr-access'] as const,
  /** `identity`: hrIdentity (who.ts). */
  of: (identity: string) => [...hrAccessKeys.all, identity] as const,
};
