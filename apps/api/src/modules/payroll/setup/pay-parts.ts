import type { SalaryComponent, SalaryComponentType, SalaryPartKind, SalaryWageGroup } from '@prisma/client';
import { refused } from '../../hr-setup/refusals';

/** A part of the pay is a row of the salary components. */
export type PartFacts = Pick<SalaryComponent, 'name' | 'type' | 'kind' | 'wageGroup'>;

/** What of a part changes the pay of everybody who has it. */
const FOR_EVERYBODY = ['kind', 'wageGroup', 'calc', 'percentOfId', 'reducedForUnpaid'] as const;
type ForEverybody = Pick<SalaryComponent, (typeof FOR_EVERYBODY)[number]>;
/** Whether a change of a part would change the pay of whoever has it. The same value again does not, nor does another name. */
export const changesPayOfAll = (before: ForEverybody, after: ForEverybody): boolean => FOR_EVERYBODY.some((field) => (before[field] ?? null) !== (after[field] ?? null));

type Kind = { type: SalaryComponentType; groups: readonly SalaryWageGroup[] };
const IN_FULL: Kind = { type: 'EARNING', groups: ['FULL'] };
const ALLOWANCE: Kind = { type: 'EARNING', groups: ['ALLOWANCE', 'FULL'] };
const OTHER_PAY: Kind = { type: 'EARNING', groups: ['FULL', 'ALLOWANCE'] };
const DEDUCTION: Kind = { type: 'DEDUCTION', groups: [] };

/**
 * What each kind is, and how it can count for PF and ESI; the first group is the start value. The deductions are a closed
 * list: there is no kind for a fine, a till shortage or a notice that was not served.
 */
export const PART_KINDS: Readonly<Record<SalaryPartKind, Kind>> = {
  BASIC: IN_FULL, DEARNESS: IN_FULL,
  HOUSE_RENT: ALLOWANCE, TRAVEL: ALLOWANCE, COMMISSION: ALLOWANCE, BONUS: ALLOWANCE,
  SPECIAL: OTHER_PAY, OTHER: OTHER_PAY,
  BILL_REFUND: { type: 'EARNING', groups: ['NEVER'] },
  DAMAGE: DEDUCTION, HOUSING: DEDUCTION, AMENITY: DEDUCTION, WELFARE_LOAN: DEDUCTION, COOPERATIVE: DEDUCTION, UNION: DEDUCTION,
  OLD_STATUTORY: DEDUCTION,
};

/** Whether unpaid days make a part less, after a change. A deduction is never less for them, so it has no such choice. */
export function reducedSetting({ type, kind, reducedForUnpaid }: Pick<SalaryComponent, 'type' | 'kind' | 'reducedForUnpaid'>, sent: boolean | undefined): boolean {
  if (sent === false && (type !== 'EARNING' || !kind)) throw refused('reducedForUnpaid', 'Only an earning with a kind has this choice.');
  return sent ?? reducedForUnpaid;
}

/** The kind and the group of a part after a change. A new kind brings its start value, unless another group is sent with it. */
export function partSettings(part: PartFacts, sent: { kind?: SalaryPartKind; wageGroup?: SalaryWageGroup }): Pick<PartFacts, 'kind' | 'wageGroup'> {
  const kind = sent.kind ?? part.kind;
  if (!kind) {
    if (sent.wageGroup) throw refused('wageGroup', 'Choose the kind first.');
    return { kind: null, wageGroup: null };
  }
  const { type, groups } = PART_KINDS[kind];
  if (type !== part.type) throw refused('kind', `Choose a kind of ${part.type === 'EARNING' ? 'earning' : 'deduction'}.`);
  if (sent.wageGroup && !groups.includes(sent.wageGroup)) throw refused('wageGroup', 'This kind cannot count for PF and ESI in that way.');
  return { kind, wageGroup: sent.wageGroup ?? (kind === part.kind ? part.wageGroup : (groups[0] ?? null)) };
}
