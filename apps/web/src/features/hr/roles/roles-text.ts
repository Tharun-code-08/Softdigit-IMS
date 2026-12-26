import type { HrRights, HrRolePerson, HrRoleStep } from '@/hooks/use-hr-roles';

/** What the person has to do, for the Owner to pass on. The server's sentence stands in for a code this page does not know. */
const TO_DO: Record<string, string> = {
  HR_NEEDS_EMAIL: 'The login needs an email address. Add one in Settings, under Users.',
  HR_NEEDS_OWN_PASSWORD: 'They have to choose their own password: sign out, press “Forgot password?” on the sign-in page, follow the email, and sign in with the new password. After that they turn on two-step verification in their account settings, or turn it off and on again.',
  HR_NEEDS_TWO_STEP: 'They have to turn on two-step verification in their account settings, signed in with their own password.',
  HR_NEEDS_NEW_TWO_STEP: 'They have to turn two-step verification off and on again in their account settings, signed in with their own password.',
};
export const toDo = ({ code, message }: NonNullable<HrRolePerson['problem']>) => TO_DO[code] ?? message;

/** Whether somebody sees salaries, and why. */
export function salaryText(person: HrRolePerson): string {
  if (person.role === 'OWNER') return 'The Owner sees everything in HR.';
  const what = person.seesBankNumbers ? 'salaries and bank numbers' : 'salaries';
  if (!person.seesSalaries) {
    const none = person.salaryRule === 'NO' ? 'Sees no salaries, because you said no.' : 'Sees no salaries.';
    return person.seesBankNumbers ? `${none} The role lets them see bank numbers.` : none;
  }
  if (person.isHr) return `Sees ${what}, because they work for HR.`;
  return person.salaryRule === 'YES' ? `Sees ${what}, because you allowed it.` : `Sees ${what}, because the role allows it.`;
}

/** `ofRole`: what the role alone allows. `approval`: who approves a payroll run. */
type Question = { title: (name: string) => string; text: (person: HrRolePerson, ofRole: HrRights[], approval: string) => string; confirm: string; done: string; danger?: boolean };
export const QUESTIONS: Record<HrRoleStep, Question> = {
  give: {
    title: (name) => `Give ${name} the HR role?`,
    text: (_, _ofRole, approval) => `They can then add and change staff, see and change pay and bank details, and prepare payroll. They keep the role they have. ${approval}`,
    confirm: 'Give the HR role',
    done: 'HR role given',
  },
  take: {
    title: (name) => `Take the HR role from ${name}?`,
    // A staff login that works for HR has nothing else here.
    text: ({ role, salaryRule }) => (role === 'STAFF' ? 'It ends at once. They work only for HR, so their login in this company ends too, unless they also use the phone app with it.' : `It ends at once. They keep their other role, and what that role allows.${salaryRule === 'YES' ? ' They still see salaries, because you allowed it. You can stop that afterwards.' : ''}`),
    confirm: 'Take the HR role away',
    done: 'HR role taken away',
    danger: true,
  },
  'salaries/allow': {
    title: (name) => `Let ${name} see salaries?`,
    // Where the role allows it, the server only takes the no away, and the whole role counts again.
    text: (_, ofRole) => (ofRole.includes('payroll:read') && ofRole.includes('payroll:manage')
      ? 'What their role allows counts again: they can then see what everybody is paid, change it, and prepare payroll runs.'
      : 'They can then see what everybody is paid, and every payroll run.'),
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
