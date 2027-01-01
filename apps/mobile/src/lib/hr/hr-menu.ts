import type { PhoneLink } from '@/lib/apps/manifest';

/** Which HR pages of this app somebody finds in the list of HR home, on top of the module and the right of each (lib/apps/manifest). The website's HrLayout. */
export type HrMenuFor = {
  answersApprovals: boolean;
  changePeople: boolean;
  /** The company has attendance, and with it approvals. */
  hasAttendance: boolean;
  hasLeave: boolean;
  /** The company has the newer parts of HR, such as its settings. */
  hasSettings: boolean;
  closesMonths: boolean;
  /** The Owner has something to give or to take away on the page of the roles. */
  needsRoles: boolean;
  /** The company has the privacy notice. */
  hasNotice: boolean;
};

/** By the `id` of the page in the manifest. A page without a rule is there for everybody who has its right. */
const RULES: Readonly<Record<string, ((has: HrMenuFor) => boolean) | undefined>> = {
  'hr-approvals': ({ answersApprovals, hasAttendance }) => answersApprovals && hasAttendance,
  // Attendance.
  'hr-attendance': ({ changePeople, hasAttendance }) => changePeople && hasAttendance,
  'hr-attendance-month': ({ changePeople, hasAttendance }) => changePeople && hasAttendance,
  'hr-attendance-selfies': ({ changePeople, hasAttendance }) => changePeople && hasAttendance,
  // The roster leads to the shifts, the holidays and the shops, and is also for somebody who may look at the staff and not change
  // them. Of the reports one is about the job histories.
  'hr-roster': ({ hasAttendance }) => hasAttendance,
  'hr-reports': ({ changePeople, hasAttendance, hasSettings }) => changePeople && (hasAttendance || hasSettings),
  'hr-setup': ({ changePeople, hasSettings }) => changePeople && hasSettings,
  // Settings. Who may not change them can look, as on the website.
  'hr-settings': ({ hasSettings }) => hasSettings,
  'hr-roles': ({ needsRoles }) => needsRoles,
  // Its pages lead to each other, and to permission.
  'hr-leave': ({ changePeople, hasLeave }) => changePeople && hasLeave,
  'hr-month-close': ({ changePeople, closesMonths }) => changePeople && closesMonths,
  // Also for somebody who may look at it and not change it, as on the website.
  'hr-notice': ({ hasNotice }) => hasNotice,
};

export const showsHrPage = (id: string, has: HrMenuFor): boolean => RULES[id]?.(has) ?? true;

/** The page that opens for somebody who has no HR home: payroll for whoever sees pay. `isOff`: the company has no HR home, and then it is the first page. The website's home/HomePage. */
export const firstPage = (links: readonly PhoneLink[], isOff: boolean): PhoneLink | undefined => (isOff ? undefined : links.find(({ id }) => id === 'hr-payroll')) ?? links[0];
