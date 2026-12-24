import { indianMobile } from '../../common/auth/staff-login';

/** Why a mobile number cannot open a login for the phone app. */
export type NumberProblem = 'NUMBER_MISSING' | 'NUMBER_WRONG' | 'NUMBER_USED_TWICE';

/** Numbers that more than one of these people has, however they were typed. */
export function numbersUsedTwice(phones: Iterable<string | null>): Set<string> {
  const seen = new Set<string>();
  const twice = new Set<string>();
  for (const phone of phones) {
    const number = indianMobile(phone);
    if (!number) continue;
    if (seen.has(number)) twice.add(number);
    seen.add(number);
  }
  return twice;
}

export function numberProblem(phone: string | null, twice: ReadonlySet<string>): NumberProblem | null {
  if (!phone?.trim()) return 'NUMBER_MISSING';
  const number = indianMobile(phone);
  if (!number) return 'NUMBER_WRONG';
  return twice.has(number) ? 'NUMBER_USED_TWICE' : null;
}
