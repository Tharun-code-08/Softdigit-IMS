/** What a staff record can say, from the website's features/hr/employees/employee-status. */
export const EMPLOYMENT_TYPES = [
  { value: 'FULL_TIME', label: 'Full time' },
  { value: 'PART_TIME', label: 'Part time' },
  { value: 'CONTRACT', label: 'Contract' },
  { value: 'INTERN', label: 'Intern' },
] as const;

export const RELATIVES = [
  { value: 'FATHER', label: 'Father' },
  { value: 'HUSBAND', label: 'Husband' },
] as const;
