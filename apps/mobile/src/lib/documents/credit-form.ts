import { lineProblems, saleItems, type SaleItem, type SaleLineDraft } from '@/lib/documents/sale-lines';
import type { FieldErrors } from '@/lib/errors';

/** The form that gives credit on a bill. Pure rules, tested in credit-form.test.ts. */
export type CreditForm = {
  reason: string;
  /** YYYY-MM-DD */
  creditDate: string;
  lines: SaleLineDraft[];
};
export type CreditBody = { customerId: string; invoiceId: string; creditDate: string; reason: string; items: SaleItem[] };

export const emptyCredit = (today: string): CreditForm => ({ reason: '', creditDate: today, lines: [] });
/** The day alone is not worth keeping. */
export const isEmptyCredit = ({ reason, lines }: CreditForm): boolean => lines.length === 0 && !reason.trim();

/** What is missing or wrong, all of it at once, by the fields of the form. */
export const creditProblems = ({ reason, creditDate, lines }: CreditForm): FieldErrors => ({
  ...(reason.trim().length < 3 ? { reason: 'Say why the credit is given' } : {}),
  ...(creditDate ? {} : { creditDate: 'Choose a date' }),
  ...(lines.length > 0 ? lineProblems(lines) : { lines: 'Pick a line from the invoice, or add one' }),
});

/** What is sent, or null while something is missing. */
export function creditBody(form: CreditForm, bill: { invoiceId: string; customerId: string }): CreditBody | null {
  const { items } = saleItems(form.lines);
  return items && Object.keys(creditProblems(form)).length === 0 ? { ...bill, creditDate: form.creditDate, reason: form.reason.trim(), items } : null;
}
