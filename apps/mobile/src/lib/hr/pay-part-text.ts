/** What a pay part can be and how it is typed, from the website's features/hr/payroll/pay-part-text. */
export const PART_KINDS = [
  { value: 'BASIC', label: 'Basic pay' },
  { value: 'DEARNESS', label: 'Dearness allowance' },
  { value: 'HOUSE_RENT', label: 'House rent' },
  { value: 'TRAVEL', label: 'Travel' },
  { value: 'COMMISSION', label: 'Commission' },
  { value: 'BONUS', label: 'Bonus' },
  { value: 'SPECIAL', label: 'Special allowance' },
  { value: 'OTHER', label: 'Another earning' },
  { value: 'BILL_REFUND', label: 'Refund of bills' },
  { value: 'DAMAGE', label: 'Damage or loss' },
  { value: 'HOUSING', label: 'Housing' },
  { value: 'AMENITY', label: 'Amenities and services' },
  { value: 'WELFARE_LOAN', label: 'Loan from the welfare fund' },
  { value: 'COOPERATIVE', label: 'Cooperative society' },
  { value: 'UNION', label: 'Union fee' },
  { value: 'OLD_STATUTORY', label: 'Old PF, ESI, tax or advance' },
] as const;

/** How it counts for PF and ESI. */
export const WAGE_GROUPS = { FULL: 'In full', ALLOWANCE: 'Only what is above half of all pay', NEVER: 'Never' };
export const PART_CALCS = { FIXED: 'An amount', PERCENT: 'A percentage of another part' };
