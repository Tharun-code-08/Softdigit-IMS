import type { SalaryComponent, SalaryPartCalc, SalaryPartKind, SalaryWageGroup } from '@/hooks/use-payroll';

/** Whether an earning counts for professional tax, and whether it is taxable pay. */
export type TaxMarks = { countsForPt: boolean; taxable: boolean };
type Kind = { value: SalaryPartKind; label: string; type: SalaryComponent['type']; groups: SalaryWageGroup[]; marks?: TaxMarks };
const earning = (value: SalaryPartKind, label: string, groups: SalaryWageGroup[], marks: Partial<TaxMarks> = {}): Kind => ({ value, label, type: 'EARNING', groups, marks: { countsForPt: true, taxable: true, ...marks } });
const deduction = (value: SalaryPartKind, label: string): Kind => ({ value, label, type: 'DEDUCTION', groups: [] });

/** What a pay part can be, how it can count for PF and ESI, the start value first, and whether it counts for the taxes. The server has the same table. */
export const PART_KINDS: readonly Kind[] = [
  earning('BASIC', 'Basic pay', ['FULL']),
  earning('DEARNESS', 'Dearness allowance', ['FULL']),
  earning('HOUSE_RENT', 'House rent', ['ALLOWANCE', 'FULL']),
  earning('TRAVEL', 'Travel', ['ALLOWANCE', 'FULL']),
  earning('COMMISSION', 'Commission', ['ALLOWANCE', 'FULL']),
  earning('BONUS', 'Bonus', ['ALLOWANCE', 'FULL'], { countsForPt: false }),
  earning('SPECIAL', 'Special allowance', ['FULL', 'ALLOWANCE']),
  earning('OTHER', 'Another earning', ['FULL', 'ALLOWANCE']),
  earning('BILL_REFUND', 'Refund of bills', ['NEVER'], { countsForPt: false, taxable: false }),
  deduction('DAMAGE', 'Damage or loss'),
  deduction('HOUSING', 'Housing'),
  deduction('AMENITY', 'Amenities and services'),
  deduction('WELFARE_LOAN', 'Loan from the welfare fund'),
  deduction('COOPERATIVE', 'Cooperative society'),
  deduction('UNION', 'Union fee'),
  deduction('OLD_STATUTORY', 'Old PF, ESI, tax or advance'),
];

export const WAGE_GROUPS: Record<SalaryWageGroup, string> = { FULL: 'In full', ALLOWANCE: 'Only what is above half of all pay', NEVER: 'Never' };

/** How a part is typed for each person. */
export const PART_CALCS: Record<SalaryPartCalc, string> = { FIXED: 'An amount', PERCENT: 'A percentage of another part' };

export const kindsOf = (type: SalaryComponent['type']) => PART_KINDS.filter((kind) => kind.type === type);
export const kindOf = (value: string | null | undefined) => PART_KINDS.find((kind) => kind.value === value);

/** Only what is another answer than the one that is there already. */
export const changedMarks = (marks: TaxMarks, before: TaxMarks | undefined): Partial<TaxMarks> => ({
  ...(marks.countsForPt !== before?.countsForPt && { countsForPt: marks.countsForPt }), ...(marks.taxable !== before?.taxable && { taxable: marks.taxable }),
});
