import type { HrRolePerson, HrRoles, HrRoleStep, RoleRight } from '@/lib/hr/role-types';
import type { HrSetting } from '@/lib/hr/settings-types';

/** The page of the roles: what each person is told to be, what the Owner can do about them, and the questions before it. The website's features/hr/roles and lib/roles. */

const ROLE_NAMES: Record<string, string> = {
  OWNER: 'Owner',
  ADMIN: 'Admin',
  INVENTORY_MANAGER: 'Inventory manager',
  PURCHASE_MANAGER: 'Purchase manager',
  SALES: 'Sales',
  EMPLOYEE: 'Employee',
  WAREHOUSE_STAFF: 'Warehouse staff',
  VIEWER: 'Viewer / auditor',
  VENDOR: 'Vendor / supplier',
  SHOP_USER: 'Warehouse staff',
  ACCOUNTANT: 'Accountant',
};
export const roleName = (role: string): string => ROLE_NAMES[role.toUpperCase()] ?? role.replace(/_/g, ' ').toLowerCase();

/** In the order of the website's table. */
export const ROLE_RIGHTS: readonly { right: RoleRight; label: string }[] = [
  { right: 'employee:write', label: 'Staff pages' },
  { right: 'employee:private', label: 'See bank numbers' },
  { right: 'payroll:read', label: 'See salaries' },
  { right: 'payroll:manage', label: 'Change pay and runs' },
  { right: 'attendance:private', label: 'See check-in photos' },
];
export const rightsText = (rights: readonly RoleRight[]) => ROLE_RIGHTS.filter(({ right }) => rights.includes(right)).map(({ label }) => label).join(' · ');

export const ROLES_TEXT = {
  ownerOnly: 'Only the Owner decides who works for HR and who sees salaries.',
  offTitle: 'The HR role is not switched on',
  off: 'Once it is switched on for your company, you decide here who works for HR and who sees salaries.',
  onlyTake: 'You can take away what was given, but give nothing new.',
  youAreTold: 'When somebody else changes the salary or bank details of staff, you are told under the bell and by email. You are not told of lines typed into a payslip: open the payslips before you approve the run.',
  aboutRoles: 'Everybody with the role has these rights, unless you said no to salaries for one person above. Where HR has its own role, only the Owner and HR change staff records and see attendance with its photos.',
  noRecord: 'So the site cannot tell which staff record is their own.',
  invitations: 'For somebody who has no login here yet. They open the HR pages for all shops and nothing else, and take no paid place.',
  cancelling: 'The link in the email stops working. You can invite them again at any time.',
  inviting: 'They can add and change staff, see and change pay and bank details, and prepare payroll.',
};

/** What the person has to do, for the Owner to pass on. The server's sentence stands in for a code this app does not know. The page of the users is on the website. */
const TO_DO: Record<string, string> = {
  HR_NEEDS_EMAIL: 'The login needs an email address. Add one on the website, in Settings, under Users.',
  HR_NEEDS_OWN_PASSWORD: 'They have to choose their own password: sign out, press “Forgot password?” on the sign-in page, follow the email, and sign in with the new password. After that they turn on two-step verification in their account settings, or turn it off and on again.',
  HR_NEEDS_TWO_STEP: 'They have to turn on two-step verification in their account settings, signed in with their own password.',
  HR_NEEDS_NEW_TWO_STEP: 'They have to turn two-step verification off and on again in their account settings, signed in with their own password.',
};
export const toDo = ({ code, message }: NonNullable<HrRolePerson['problem']>) => TO_DO[code] ?? message;

/** Whether somebody sees salaries, and why. */
export function salaryText({ role, isHr, seesSalaries, seesBankNumbers, salaryRule }: HrRolePerson): string {
  if (role === 'OWNER') return 'The Owner sees everything in HR.';
  const what = seesBankNumbers ? 'salaries and bank numbers' : 'salaries';
  if (!seesSalaries) {
    const none = salaryRule === 'NO' ? 'Sees no salaries, because you said no.' : 'Sees no salaries.';
    return seesBankNumbers ? `${none} The role lets them see bank numbers.` : none;
  }
  if (isHr) return `Sees ${what}, because they work for HR.`;
  return salaryRule === 'YES' ? `Sees ${what}, because you allowed it.` : `Sees ${what}, because the role allows it.`;
}

export const roleLine = ({ role, email, problem }: HrRolePerson) => `${role === 'STAFF' ? 'Staff login' : roleName(role)} · ${problem?.code === 'HR_NEEDS_EMAIL' || !email ? 'No email address' : email}`;

/** Whether the Owner has given or refused this person something beside their role. */
export const hasHrMark = ({ isHr, salaryRule }: Pick<HrRolePerson, 'isHr' | 'salaryRule'>) => isHr || salaryRule !== 'ROLE';
/** Whether there is anything on the page of the roles while the company has no HR role: only what can be taken away. */
export const hasMarks = (roles: Pick<HrRoles, 'people' | 'invitations'> | undefined) => !!roles && (roles.people.some(hasHrMark) || !!roles.invitations?.length);

export type PersonView = {
  /** What is missing before HR opens for them, with a heading. */
  waits: { title: string; text: string } | null;
  /** The login is paused, so nothing can be given. */
  paused: string | null;
  /** Nobody can tell which staff record is theirs. */
  hasNoRecord: boolean;
  steps: HrRoleStep[];
};
/** `mayGive`: the company has an HR role, and its plan runs. Taking away always works. */
export function personView(person: HrRolePerson, ofRole: readonly RoleRight[], mayGive: boolean): PersonView {
  const { role, active, isHr, seesSalaries, seesBankNumbers, canBeHr, canSeeSalaries, problem, employee } = person;
  const isOwner = role === 'OWNER';
  const wasGiven = isHr || seesSalaries;
  // The same conditions count for somebody whose role shows only bank numbers or check-in photos.
  const isInHr = wasGiven || (mayGive && (seesBankNumbers || ofRole.includes('attendance:private')));
  // The server refuses to give anything to a paused login, or before the person has done their part.
  const isReady = mayGive && active && !problem;
  const waitsForThem = problem && (isInHr || (mayGive && (canBeHr || canSeeSalaries)));
  const steps: (HrRoleStep | false)[] = [
    isReady && canBeHr && !isHr && 'give',
    isReady && canSeeSalaries && !seesSalaries && 'salaries/allow',
    isHr && 'take',
    seesSalaries && !isHr && !isOwner && 'salaries/refuse',
  ];
  return {
    waits: waitsForThem ? { title: isInHr ? 'HR does not open for them yet' : 'Not ready for HR or salaries yet', text: toDo(problem) } : null,
    paused: active || !mayGive || wasGiven ? null
      : role === 'STAFF' ? 'Unblock the login on their staff record, under Login and phones, before you give anything.'
      : 'Reactivate the login on the website, in Settings, under Users, before you give anything.',
    hasNoRecord: isInHr && !isOwner && !employee,
    steps: steps.filter((step) => step !== false),
  };
}

export const STEP_LABEL: Record<HrRoleStep, string> = { give: 'Give the HR role', take: 'Take the HR role away', 'salaries/allow': 'Let them see salaries', 'salaries/refuse': 'Stop seeing salaries' };

/** `ofRole`: what the role alone allows. `approval`: who approves a payroll run. */
type Question = { title: (name: string) => string; text: (person: HrRolePerson, ofRole: readonly RoleRight[], approval: string) => string; confirm: string; done: string; danger?: true };
export const ROLE_QUESTIONS: Record<HrRoleStep, Question> = {
  give: {
    title: (name) => `Give ${name} the HR role?`,
    text: (_, _ofRole, approval) => `They can then add and change staff, see and change pay and bank details, and prepare payroll. They keep the role they have. ${approval}`,
    confirm: 'Give the HR role',
    done: 'HR role given',
  },
  take: {
    title: (name) => `Take the HR role from ${name}?`,
    // A staff login that works for HR has nothing else here.
    text: ({ role, salaryRule }) =>
      role === 'STAFF'
        ? 'It ends at once. They work only for HR, so their login in this company ends too, unless they also use the phone app with it.'
        : `It ends at once. They keep their other role, and what that role allows.${salaryRule === 'YES' ? ' They still see salaries, because you allowed it. You can stop that afterwards.' : ''}`,
    confirm: 'Take the HR role away',
    done: 'HR role taken away',
    danger: true,
  },
  'salaries/allow': {
    title: (name) => `Let ${name} see salaries?`,
    // Where the role allows it, the server only takes the no away, and the whole role counts again.
    text: (_, ofRole) =>
      ofRole.includes('payroll:read') && ofRole.includes('payroll:manage')
        ? 'What their role allows counts again: they can then see what everybody is paid, change it, and prepare payroll runs.'
        : 'They can then see what everybody is paid, and every payroll run.',
    confirm: 'Let them see salaries',
    done: 'Salaries allowed',
  },
  'salaries/refuse': {
    title: (name) => `Stop ${name} from seeing salaries?`,
    text: () => 'It ends at once: they see no pay and no payroll run, whatever their role allows.',
    confirm: 'Stop it',
    done: 'They see no salaries any more',
    danger: true,
  },
};

/** Who approves a payroll run, for the Owner who gives somebody the HR role. `settings`: undefined until they are known, which is something else than no such setting. */
export function approvalSentence(settings: readonly Pick<HrSetting, 'key' | 'now'>[] | undefined, isError: boolean): string {
  if (!settings) return isError ? 'Who can approve a payroll run did not load. Look on Pay setup first.' : 'Loading who can approve a payroll run.';
  const setting = settings.find(({ key }) => key === 'PAYROLL_APPROVAL');
  if (!setting) return 'Only you can approve a payroll run.';
  return setting.now.value === 'HR' ? 'They can also approve a payroll run without the pay of anybody in HR.' : 'Only you can approve a payroll run, unless you choose otherwise on Pay setup.';
}
