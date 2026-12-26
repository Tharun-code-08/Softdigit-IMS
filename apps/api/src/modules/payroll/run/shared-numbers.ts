import { indianMobile } from '../../../common/auth/staff-login';
import { byName, type Named } from '../../hr-setup-list/setup-facts';
import { groupBy } from '../run-staff';

/** Who has a number that somebody else has too. No database here. The numbers are opened for this and kept nowhere. */
export type Numbers = Named & { account: string | null; upi: string | null; phone: string | null; pan: string | null; idNumber: string | null; uan: string | null; esiNumber: string | null };
/** `what`: "bank account". `with`: everybody else who has it. */
export type Shared = { code: 'SAME_ACCOUNT' | 'SAME_PHONE' | 'SAME_ID'; what: string; with: Named[] };

const KINDS: (Pick<Shared, 'code' | 'what'> & { of: (numbers: Numbers) => string | null })[] = [
  { code: 'SAME_ACCOUNT', what: 'bank account', of: ({ account }) => account },
  { code: 'SAME_ACCOUNT', what: 'UPI ID', of: ({ upi }) => upi },
  { code: 'SAME_PHONE', what: 'mobile number', of: ({ phone }) => indianMobile(phone) },
  { code: 'SAME_ID', what: 'PAN', of: ({ pan }) => pan },
  { code: 'SAME_ID', what: 'ID number', of: ({ idNumber }) => idNumber },
  { code: 'SAME_ID', what: 'PF number', of: ({ uan }) => uan },
  { code: 'SAME_ID', what: 'ESI number', of: ({ esiNumber }) => esiNumber },
];

/** By the id of each person who shares one. Spaces and small letters make no other number. */
export function sharedNumbers(people: readonly Numbers[]): Map<string, Shared[]> {
  const shared = new Map<string, Shared[]>();
  for (const { code, what, of } of KINDS) {
    const withNumber = people.flatMap((person) => {
      const number = of(person)?.replace(/\s/g, '').toUpperCase();
      return number ? [{ id: person.id, name: person.name, number }] : [];
    });
    for (const group of groupBy(withNumber, ({ number }) => number).values()) {
      for (const { id } of group) {
        const others = group.filter((other) => other.id !== id).map((other) => ({ id: other.id, name: other.name })).sort(byName);
        if (others.length) shared.set(id, [...(shared.get(id) ?? []), { code, what, with: others }]);
      }
    }
  }
  return shared;
}
