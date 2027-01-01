import { describeError } from '@/lib/errors';
import type { PersonRef } from '@/lib/hr/people';
import { roleName } from '@/lib/hr/role-text';
import type { HrRolePerson } from '@/lib/hr/role-types';

/** Inviting somebody to work for HR alone: what is typed, and what is sent. The website's features/hr/roles/HrInvitations. */

/** `record`: whether the person is in the staff list. Empty until it is answered: the question is never passed over. */
export type HrInviteForm = { email: string; name: string; record: '' | 'listed' | 'none'; employee: PersonRef | null };
export const EMPTY_INVITE: HrInviteForm = { email: '', name: '', record: '', employee: null };

export const RECORD_CHOICES: readonly { value: 'listed' | 'none'; title: string; body?: string }[] = [
  { value: 'listed', title: 'They are in the staff list', body: 'Then they cannot change their own pay. Only you can.' },
  { value: 'none', title: 'Not in the staff list' },
];

export const inviteProblems = ({ email, record, employee }: HrInviteForm): Record<string, string> => ({
  ...(/^\S+@\S+\.\S+$/.test(email.trim()) ? {} : { email: 'Type their email address' }),
  ...(record ? {} : { record: 'Say whether they are in the staff list' }),
  ...(record === 'listed' && !employee ? { employee: 'Choose their staff record' } : {}),
});

/** The server refuses it when nobody has said whether there is a staff record, so without one it gets null. */
export const inviteBody = ({ email, name, record, employee }: HrInviteForm) => ({ email: email.trim(), ...(name.trim() ? { name: name.trim() } : {}), employeeId: record === 'listed' ? (employee?.id ?? null) : null });

/** For an email that has a login here already: who that is. The server's sentence speaks of the Owner, who is the one reading this. Null for any other refusal. */
export function memberProblem(error: unknown, people: readonly HrRolePerson[], email: string): string | null {
  if (describeError(error).code !== 'ALREADY_MEMBER') return null;
  const member = people.find((person) => person.email?.toLowerCase() === email.trim().toLowerCase());
  if (member?.isHr) return 'They already work for HR here.';
  if (member?.role === 'OWNER') return 'This is the login of an Owner, who sees everything in HR already.';
  if (member?.canBeHr === false) return `Somebody with the role ${roleName(member.role)} cannot work for HR.`;
  return 'This person already has a login in your company. Close this window and give them the HR role in the list of people.';
}
