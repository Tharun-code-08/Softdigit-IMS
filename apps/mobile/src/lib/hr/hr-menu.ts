/** Which HR pages of this app somebody finds in the list of HR home, on top of the module and the right of each (lib/apps/manifest). The website's HrLayout. */
export type HrMenuFor = {
  answersApprovals: boolean;
  changePeople: boolean;
  /** The company has attendance, and with it approvals. */
  hasAttendance: boolean;
  /** The company has the newer parts of HR, such as its settings. */
  hasSettings: boolean;
};

export function showsHrPage(id: string, { answersApprovals, changePeople, hasAttendance, hasSettings }: HrMenuFor): boolean {
  if (id === 'hr-approvals') return answersApprovals && hasAttendance;
  return id !== 'hr-setup' || (changePeople && hasSettings);
}
