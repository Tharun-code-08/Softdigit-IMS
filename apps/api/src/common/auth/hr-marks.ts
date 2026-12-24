/**
 * The marks on a membership beside its role: whether the person works for HR, and the Owner's yes or no to seeing
 * salaries. They belong to one stay in the company, so leaving it and joining it again both clear them.
 */
export const NO_HR_MARKS = { isHr: false, seesPay: null } as const;
export type HrMarks = { isHr?: boolean | null; seesPay?: boolean | null };

/** What working for HR gives beside the role. */
export const HR_PERMISSIONS = ['employee:read', 'employee:write', 'employee:private', 'payroll:read', 'payroll:manage', 'attendance:private'] as const;
const PAY_PERMISSIONS: ReadonlySet<string> = new Set(['payroll:read', 'payroll:manage']);

/** The rights of a role in a company, with the marks of one person there. HR comes last: it always has its rights. */
export function withHrMarks(ofRole: string[], marks: HrMarks | null | undefined): string[] {
  let held = ofRole;
  if (marks?.seesPay === false) held = held.filter((permission) => !PAY_PERMISSIONS.has(permission));
  if (marks?.seesPay) held = [...held, 'payroll:read'];
  if (marks?.isHr) held = [...held, ...HR_PERMISSIONS];
  return held === ofRole ? ofRole : [...new Set(held)];
}
