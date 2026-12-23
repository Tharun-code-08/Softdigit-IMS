const same = (values: string[]) => values.map((value) => ({ value, label: value }));

export const DEPARTMENTS = same(['Sales', 'Billing', 'Tailoring', 'Stock', 'Accounts']);
/* The same choices as the site's employee form (pages/employees/EmployeeEditor.tsx). */
export const EMPLOYMENT_TYPES = same(['Full time', 'Part time', 'Contract', 'Intern']);
export const PAY_BASES = same(['Per month', 'Per hour']);
export const STATUSES = [{ value: 'active', label: 'Active' }, { value: 'notice', label: 'On notice' }, { value: 'archived', label: 'Archived' }];
