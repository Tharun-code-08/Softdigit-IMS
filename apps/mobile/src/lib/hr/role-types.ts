/** Who works for HR and who sees salaries, as the server sends it to the Owner (the website's hooks/use-hr-roles). */
export type RoleRight = 'employee:write' | 'employee:private' | 'payroll:read' | 'payroll:manage' | 'attendance:private';

/** Somebody with a paid login of the company, or one who works for HR alone. */
export type HrRolePerson = {
  userId: string;
  name: string;
  /** Null for a staff login, which has none. */
  email: string | null;
  role: string;
  /** False while the login is paused. */
  active: boolean;
  isHr: boolean;
  seesSalaries: boolean;
  seesBankNumbers: boolean;
  /** Whether the role says who sees salaries, or the Owner said yes or no for this login. */
  salaryRule: 'ROLE' | 'YES' | 'NO';
  canBeHr: boolean;
  canSeeSalaries: boolean;
  /** What the person has to do before HR opens for them. */
  problem: { code: string; message: string } | null;
  /** The staff record of this login. */
  employee: { id: string; name: string } | null;
};

/** An open invitation to work for HR alone. `employee`: the staff record the Owner chose for the person, if any. */
export type HrInvitation = { id: string; email: string; name: string | null; invitedAt: string; expiresAt: string; employee: { id: string; name: string } | null };
export type HrRoleRights = { name: string; rights: RoleRight[] };
/** `available`: the company has an HR role. Without it nothing can be given, only taken away. */
export type HrRoles = { available: boolean; people: HrRolePerson[]; /** An older server leaves it out. */ invitations?: HrInvitation[]; roles: HrRoleRights[] };
export type HrRoleStep = 'give' | 'take' | 'salaries/allow' | 'salaries/refuse';
