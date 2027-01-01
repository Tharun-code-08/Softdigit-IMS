import { paise, sentAmount } from '@/lib/hr/amounts';
import type { HrRequest } from '@/lib/hr/answer-request';
import { formatMonth } from '@/lib/hr/dates';
import { people, rupees } from '@/lib/hr/payroll-format';

/** What people were paid in the tax year before the first month of the new payroll. The website's features/hr/payroll/opening and hooks/use-opening-totals. */

export type TotalsField = 'pay' | 'payWithoutBonus' | 'incomeTax' | 'ptFirstHalf' | 'ptSecondHalf' | 'lastYearPay';
/** Amounts are text. */
export type OpeningAmounts = {
  pay: string;
  payWithoutBonus: string;
  incomeTax: string;
  /** Professional tax of April to September, and of October to March. "0": not taken yet. Null: nobody has said. */
  ptFirstHalf: string | null;
  ptSecondHalf: string | null;
  /** Null: not known. */
  lastYearPay: string | null;
};
export type PersonTotals = {
  employee: { id: string; name: string; employeeCode: string };
  /** False without the right to change pay, and for the own record: the Owner enters that one. */
  mayChange: boolean;
  /** 0 while nothing is saved. */
  version: number;
  /** Null: none for this first month. */
  totals: OpeningAmounts | null;
};
export type TotalsColumn = { field: TotalsField; name: string; /** What to type, in the words of the server. */ about: string };
export type OpeningTotals = {
  firstMonth: string;
  /** The last day that the totals are about. */
  until: string;
  /** What this first month asks for, by the names it has in the file. */
  columns: TotalsColumn[];
  missing: number;
  /** False: somebody without totals may not be named, so no page may say that all is done. */
  tellsAll: boolean;
  people: PersonTotals[];
};

export const TOTALS_WORDS = {
  about: 'What each person was paid before the first month of the new payroll. The taxes of the year are worked out with it.',
  monthHint: 'The first month of the new payroll. The totals go up to the day before.',
  alsoHere: 'Also those that were paid by the payroll here.',
  card: 'What each person was paid in this tax year before the new payroll, and in the one before.',
  notPaid: 'None yet',
  ownerEnters: 'The Owner enters this.',
  nobody: 'Nobody to show',
  all: 'Everybody has opening totals',
  nobodyElse: 'Nobody else is missing here',
  ownerSees: 'The Owner sees whether everybody has them.',
  done: 'Opening totals saved',
} as const;
/** Somebody whose pay is hidden is not in the list any more either. */
export const TOTALS_GONE = 'Nobody asks for the totals of this person any more. Close this and look at the list.';
/** Stands for 0 in a half-year of professional tax, here as in the file. */
export const NOT_TAKEN = 'Not taken yet';
export const isTax = (field: TotalsField) => field === 'ptFirstHalf' || field === 'ptSecondHalf';
const isNeeded = (field: TotalsField) => field === 'pay' || field === 'payWithoutBonus';
const isZero = (amount: string) => paise(amount) === 0;

/** One number of somebody who has totals. */
export function shownAmount(field: TotalsField, amount: string | null): string {
  if (amount === null) return isTax(field) ? 'Nobody has said' : 'Not known';
  return isTax(field) && isZero(amount) ? NOT_TAKEN : rupees(amount);
}
/** One row: its first number, and all of them after a tap. */
export const totalsFacts = (totals: OpeningAmounts, columns: readonly TotalsColumn[]) => columns.map(({ field, name }) => ({ label: name, value: shownAmount(field, totals[field]) }));

/** What stands in place of the list. For whoever does not see everybody it never says that all is done. */
export function emptyTotals({ firstMonth, tellsAll }: Pick<OpeningTotals, 'firstMonth' | 'tellsAll'>, onlyMissing: boolean): { isDone: boolean; title: string; message: string } {
  const month = formatMonth(firstMonth);
  if (!onlyMissing) return { isDone: false, title: TOTALS_WORDS.nobody, message: `Nobody who works here in ${month} did before.` };
  return tellsAll ? { isDone: true, title: TOTALS_WORDS.all, message: `Nobody is missing for ${month}.` } : { isDone: false, title: TOTALS_WORDS.nobodyElse, message: TOTALS_WORDS.ownerSees };
}
/** The same in a sentence, on Pay setup. */
export function missingTotalsText({ missing, tellsAll }: Pick<OpeningTotals, 'missing' | 'tellsAll'>): string {
  if (missing > 0) return `${people(missing)} ${missing === 1 ? 'has' : 'have'} none yet.`;
  return tellsAll ? 'Everybody has them.' : `Nobody else is missing here. ${TOTALS_WORDS.ownerSees}`;
}

/** `version`: of the totals that the window shows. */
export type TotalsForm = Record<TotalsField, string> & { version: number };
export function totalsStart({ version, totals }: Pick<PersonTotals, 'version' | 'totals'>): TotalsForm {
  const text = (field: TotalsField) => {
    const amount = totals?.[field] ?? null;
    return amount !== null && isTax(field) && isZero(amount) ? NOT_TAKEN : (amount ?? '');
  };
  return { version, pay: text('pay'), payWithoutBonus: text('payWithoutBonus'), incomeTax: text('incomeTax'), ptFirstHalf: text('ptFirstHalf'), ptSecondHalf: text('ptSecondHalf'), lastYearPay: text('lastYearPay') };
}

const AMOUNT = /^\d{1,12}(\.\d{1,2})?$/;
/** As the server takes it. Null: an empty field. */
function amountIn(field: TotalsField, typed: string): string | null {
  const text = typed.trim();
  if (!text) return null;
  return isTax(field) && text === NOT_TAKEN ? '0' : sentAmount(text);
}
/** What is sent, and what is wrong by field. What this first month does not ask for is 0, or null where null is possible. */
export function readTotals(typed: TotalsForm, columns: readonly TotalsColumn[]): { amounts: OpeningAmounts; wrong: Record<string, string> } {
  const asked = columns.map(({ field }) => field);
  const read = (field: TotalsField) => (asked.includes(field) ? amountIn(field, typed[field]) : null);
  const wrong = asked.flatMap((field): [string, string][] => {
    const amount = read(field);
    if (amount === null) return isNeeded(field) ? [[field, 'Type the salary, or 0.']] : [];
    return AMOUNT.test(amount) ? [] : [[field, 'Type an amount such as 145000 or 145000.50.']];
  });
  return {
    amounts: {
      pay: read('pay') ?? '0', payWithoutBonus: read('payWithoutBonus') ?? '0', incomeTax: read('incomeTax') ?? '0',
      ptFirstHalf: read('ptFirstHalf'), ptSecondHalf: read('ptSecondHalf'), lastYearPay: read('lastYearPay'),
    },
    wrong: Object.fromEntries(wrong),
  };
}
export const totalsRequest = (employeeId: string, firstMonth: string, typed: TotalsForm, columns: readonly TotalsColumn[]): HrRequest => ({
  method: 'PUT', path: `/payroll/employees/${encodeURIComponent(employeeId)}/opening-totals`, body: { firstMonth, ...readTotals(typed, columns).amounts, version: typed.version },
});
/** `month`: '' for the one of the company. */
export const openingAsked = ({ month, onlyMissing }: { month: string; onlyMissing: boolean }): { firstMonth?: string; show?: 'missing' } => ({ ...(month ? { firstMonth: month } : {}), ...(onlyMissing ? { show: 'missing' } : {}) });
