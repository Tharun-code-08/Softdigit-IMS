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
};

/** By the `id` of the page in the manifest. A page without a rule is there for everybody who has its right. */
const RULES: Readonly<Record<string, ((has: HrMenuFor) => boolean) | undefined>> = {
  'hr-approvals': ({ answersApprovals, hasAttendance }) => answersApprovals && hasAttendance,
  'hr-setup': ({ changePeople, hasSettings }) => changePeople && hasSettings,
};

export const showsHrPage = (id: string, has: HrMenuFor): boolean => RULES[id]?.(has) ?? true;
