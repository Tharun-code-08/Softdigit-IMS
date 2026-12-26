import type { SalaryComponent, SalaryPartCalc, SalaryPartKind, SalaryWageGroup } from '@/hooks/use-payroll';

type Kind = { value: SalaryPartKind; label: string; type: SalaryComponent['type']; groups: SalaryWageGroup[] };
const earning = (value: SalaryPartKind, label: string, groups: SalaryWageGroup[]): Kind => ({ value, label, type: 'EARNING', groups });
const deduction = (value: SalaryPartKind, label: string): Kind => ({ value, label, type: 'DEDUCTION', groups: [] });

/** What a pay part can be, and how it can count for PF and ESI, the start value first. The server has the same table. */
export const PART_KINDS: readonly Kind[] = [
  earning('BASIC', 'Basic pay', ['FULL']),
  earning('DEARNESS', 'Dearness allowance', ['FULL']),
  earning('HOUSE_RENT', 'House rent', ['ALLOWANCE', 'FULL']),
  earning('TRAVEL', 'Travel', ['ALLOWANCE', 'FULL']),
  earning('COMMISSION', 'Commission', ['ALLOWANCE', 'FULL']),
  earning('BONUS', 'Bonus', ['ALLOWANCE', 'FULL']),
  earning('SPECIAL', 'Special allowance', ['FULL', 'ALLOWANCE']),
  earning('OTHER', 'Another earning', ['FULL', 'ALLOWANCE']),
  earning('BILL_REFUND', 'Refund of bills', ['NEVER']),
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
