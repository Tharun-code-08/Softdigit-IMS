import type { StatusName } from '@/lib/hr/status-words';

/** The setup list: what HR has entered and what is missing. The website's hooks/use-setup-list and features/hr/setup/setup-text. */
export type SetupGroup = 'PEOPLE' | 'ATTENDANCE' | 'LEAVE';
/** `MISSING` has to be done before the part starts. `LOOK` is worth a look and stops nothing. */
export type SetupState = 'DONE' | 'MISSING' | 'LOOK';
/** The server writes `text`, and knows the page of the website where the thing is entered. */
export type SetupLine = { key: string; group: SetupGroup; state: SetupState; count: number; text: string; to: string };

const TITLES: Record<string, string> = {
  employees: 'Employees',
  joiningDay: 'Joining days',
  lastDay: 'Last days',
  birthDate: 'Dates of birth',
  registerFacts: 'Facts for the registers',
  mobileNumbers: 'Mobile numbers',
  managers: 'Managers',
  managersInApp: 'Managers in the phone app',
  contactPerson: 'HR contact person',
  privacyNotice: 'Privacy notice',
  fullAadhaar: 'Full Aadhaar numbers',
  leaverLogins: 'Logins of leavers',
  shopLocations: 'Location of each shop',
  shifts: 'Shifts',
  usualShift: 'Usual shift',
  holidays: 'Holidays of this year',
  firstDay: 'First day of attendance',
  openingBalances: 'Opening balances of leave',
};
/** A line this page does not know yet still shows: with the server's sentence as its title. */
export const titleOf = (line: SetupLine) => TITLES[line.key] ?? line.text;

export const GROUPS: { key: SetupGroup; title: string }[] = [
  { key: 'PEOPLE', title: 'People' },
  { key: 'ATTENDANCE', title: 'Attendance' },
  { key: 'LEAVE', title: 'Leave' },
];

export const STATE: Record<SetupState, StatusName> = { DONE: 'setup-done', MISSING: 'setup-missing', LOOK: 'setup-look' };

/** What the page says on top. */
export function summaryOf(lines: SetupLine[]) {
  const count = (state: SetupState) => lines.filter((line) => line.state === state).length;
  const missing = count('MISSING');
  const look = count('LOOK');
  const worthALook = look ? `${look} more ${look === 1 ? 'is' : 'are'} worth a look, but ${look === 1 ? 'stops' : 'stop'} nothing.` : undefined;
  if (missing) return { tone: 'warning' as const, title: `${missing} ${missing === 1 ? 'thing is' : 'things are'} missing`, message: worthALook };
  if (look) return { tone: 'success' as const, title: 'Nothing is missing', message: `${look} ${look === 1 ? 'line is' : 'lines are'} worth a look, but ${look === 1 ? 'stops' : 'stop'} nothing.` };
  return { tone: 'success' as const, title: 'Everything is done', message: undefined };
}
