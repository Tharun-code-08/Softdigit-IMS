import type { SalaryComponent, SalaryComponentType, SalaryPartKind, SalaryWageGroup } from '@prisma/client';
import { refused } from '../../hr-setup/refusals';

/** A part of the pay is a row of the salary components. */
export type PartFacts = Pick<SalaryComponent, 'name' | 'type' | 'kind' | 'wageGroup'>;

/** What of a part changes the pay of everybody who has it. */
const FOR_EVERYBODY = ['kind', 'wageGroup', 'calc', 'percentOfId', 'reducedForUnpaid', 'countsForPt', 'taxable'] as const;
type ForEverybody = Pick<SalaryComponent, (typeof FOR_EVERYBODY)[number]>;
/** Whether a change of a part would change the pay of whoever has it. The same value again does not, nor does another name. */
export function changesPayOfAll(before: ForEverybody, after: ForEverybody): boolean {
  // An empty mark counts as its kind says.
  const [was, is] = [before, after].map((part) => ({ ...part, ...taxMarks(part) }));
  return FOR_EVERYBODY.some((field) => (was[field] ?? null) !== (is[field] ?? null));
}

/** `countsForPt`, `taxable`: whether such an earning counts for professional tax, and whether it is taxable pay. */
type TaxMarks = { countsForPt: boolean; taxable: boolean };
type Kind = { type: SalaryComponentType; groups: readonly SalaryWageGroup[] } & Partial<TaxMarks>;
const FOR_BOTH: TaxMarks = { countsForPt: true, taxable: true };
const IN_FULL: Kind = { type: 'EARNING', groups: ['FULL'], ...FOR_BOTH };
const ALLOWANCE: Kind = { type: 'EARNING', groups: ['ALLOWANCE', 'FULL'], ...FOR_BOTH };
const OTHER_PAY: Kind = { type: 'EARNING', groups: ['FULL', 'ALLOWANCE'], ...FOR_BOTH };
const DEDUCTION: Kind = { type: 'DEDUCTION', groups: [] };

/**
 * What each kind is, how it can count for PF and ESI, and whether it counts for the taxes; the first group is the start value.
 * The deductions are a closed list: there is no kind for a fine, a till shortage or a notice that was not served.
 */
export const PART_KINDS: Readonly<Record<SalaryPartKind, Kind>> = {
  BASIC: IN_FULL, DEARNESS: IN_FULL,
  HOUSE_RENT: ALLOWANCE, TRAVEL: ALLOWANCE, COMMISSION: ALLOWANCE, BONUS: { ...ALLOWANCE, countsForPt: false },
  SPECIAL: OTHER_PAY, OTHER: OTHER_PAY,
  BILL_REFUND: { type: 'EARNING', groups: ['NEVER'], countsForPt: false, taxable: false },
  DAMAGE: DEDUCTION, HOUSING: DEDUCTION, AMENITY: DEDUCTION, WELFARE_LOAN: DEDUCTION, COOPERATIVE: DEDUCTION, UNION: DEDUCTION,
  OLD_STATUTORY: DEDUCTION,
};

/** The marks of a part as they are stored: empty where its kind says it. */
export type MarkedPart = Pick<SalaryComponent, 'kind' | 'countsForPt' | 'taxable'>;
/** Whether a part counts for professional tax and as taxable pay. Null for a deduction, and while a part has no kind. */
export function taxMarks({ kind, countsForPt, taxable }: MarkedPart): { countsForPt: boolean | null; taxable: boolean | null } {
  const byKind = kind && PART_KINDS[kind];
  if (!byKind || byKind.type !== 'EARNING') return { countsForPt: null, taxable: null };
  return { countsForPt: countsForPt ?? byKind.countsForPt ?? null, taxable: taxable ?? byKind.taxable ?? null };
}

/** The marks as they are stored after a change. A new kind brings its own. One that is as the kind says stays empty. */
export function markSettings(part: Pick<SalaryComponent, 'type'> & MarkedPart, kind: SalaryPartKind | null, sent: { countsForPt?: boolean; taxable?: boolean }): Pick<SalaryComponent, 'countsForPt' | 'taxable'> {
  const after = (field: 'countsForPt' | 'taxable'): boolean | null => {
    const value = sent[field] ?? null;
    if (value === null) return kind === part.kind ? part[field] : null;
    if (part.type !== 'EARNING') throw refused(field, 'Only an earning has this choice.');
    if (!kind) throw refused(field, 'Choose the kind first.');
    return value === PART_KINDS[kind][field] ? null : value;
  };
  return { countsForPt: after('countsForPt'), taxable: after('taxable') };
}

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
