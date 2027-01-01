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
};

/** By the `id` of the page in the manifest. A page without a rule is there for everybody who has its right. */
const RULES: Readonly<Record<string, ((has: HrMenuFor) => boolean) | undefined>> = {
  'hr-approvals': ({ answersApprovals, hasAttendance }) => answersApprovals && hasAttendance,
  // Attendance.
  'hr-attendance': ({ changePeople, hasAttendance }) => changePeople && hasAttendance,
  'hr-attendance-month': ({ changePeople, hasAttendance }) => changePeople && hasAttendance,
  'hr-attendance-selfies': ({ changePeople, hasAttendance }) => changePeople && hasAttendance,
  // The roster leads to the shifts, the holidays and the shops. Of the reports one is about the job histories.
  'hr-roster': ({ changePeople, hasAttendance }) => changePeople && hasAttendance,
  'hr-reports': ({ changePeople, hasAttendance, hasSettings }) => changePeople && (hasAttendance || hasSettings),
  'hr-setup': ({ changePeople, hasSettings }) => changePeople && hasSettings,
  // Settings. Who may not change them can look, as on the website.
  'hr-settings': ({ hasSettings }) => hasSettings,
  'hr-roles': ({ needsRoles }) => needsRoles,
};

export const showsHrPage = (id: string, has: HrMenuFor): boolean => RULES[id]?.(has) ?? true;
