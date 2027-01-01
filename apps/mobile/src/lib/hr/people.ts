import type { StatusName } from '@/lib/hr/status-words';

/** Somebody to choose from the staff. The website's features/hr/employees/EmployeePicker. */
export type PersonRef = { id: string; name: string; employeeCode: string };
export type PersonFound = PersonRef & {
  designation: string | null;
  department: string | null;
  isActive: boolean;
  status: 'ACTIVE' | 'ON_NOTICE' | 'EXITED' | null;
  /** Only for those who see pay at all: nobody but the Owner sees what this person earns. */
  payHidden: boolean;
};

type Raw = PersonRef & { designation?: string | null; department?: { name: string } | null; isActive?: boolean; status?: PersonFound['status']; payHidden?: boolean };
/** Only what the list shows: the server sends the phone number and more with each person. */
export function readPerson(raw: unknown): PersonFound {
  const { id, name, employeeCode, designation, department, isActive, status, payHidden } = raw as Raw;
  return { id, name, employeeCode, designation: designation ?? null, department: department?.name ?? null, isActive: isActive !== false, status: status ?? null, payHidden: payHidden === true };
}

export const refOf = ({ id, name, employeeCode }: PersonRef): PersonRef => ({ id, name, employeeCode });
/** "Asha Rao · EMP-00012" */
export const personLabel = ({ name, employeeCode }: PersonRef) => `${name} · ${employeeCode}`;
/** "EMP-00012 · Cashier · Sales" */
export const personDetails = ({ employeeCode, designation, department }: PersonFound) => [employeeCode, designation, department].filter(Boolean).join(' · ');

/** What one has to know before choosing somebody: that they are in the archive or have left, and that their pay is hidden. */
export function personMarks({ isActive, status, payHidden }: PersonFound): StatusName[] {
  const left: StatusName[] = !isActive ? ['archived'] : status === 'EXITED' ? ['exited'] : status === 'ON_NOTICE' ? ['notice'] : [];
  return payHidden ? [...left, 'pay-hidden'] : left;
}

/** One more, or one less, of many. */
export const withPerson = (people: readonly PersonRef[], person: PersonRef): PersonRef[] =>
  people.some(({ id }) => id === person.id) ? people.filter(({ id }) => id !== person.id) : [...people, refOf(person)];
