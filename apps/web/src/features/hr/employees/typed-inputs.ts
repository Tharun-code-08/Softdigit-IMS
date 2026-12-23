/** The first year taken for a date in someone's record, and for a date in payroll. The server has the same limits. */
export const FIRST_EMPLOYEE_YEAR = 1900;
export const FIRST_PAYROLL_YEAR = 2000;

/**
 * Date and number boxes holding text the browser cannot read, as errors by the box's `name`. Such a box has the value
 * '', the same as an empty one, and going from empty to half-typed fires no event: so this is read from the page when
 * the form is submitted.
 */
export function unfinishedInputs(root: ParentNode | null): Record<string, string> {
  const errors: Record<string, string> = {};
  root?.querySelectorAll<HTMLInputElement>('input[type="date"], input[type="number"]').forEach((input) => {
    if (input.validity.badInput) errors[input.name] = input.type === 'date' ? 'Finish the date or clear it' : 'Finish the number or clear it';
  });
  return errors;
}

/** What is wrong with the year of a YYYY-MM-DD date, or ''. "12/12/20" is read as the year 20, not 2020. */
export function yearProblem(date: string, firstYear: number): string {
  const year = date.split('-')[0];
  return year.length === 4 && Number(year) >= firstYear ? '' : `Type the year with four digits, ${firstYear} or later`;
}
