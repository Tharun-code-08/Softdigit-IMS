import { Prisma } from '@prisma/client';
import { csvOf, type Table, xlsxOf } from '../../../common/spreadsheets/table-file';
import { normalizeSpaces } from '../../../common/utils/normalize';
import type { AccountFacts } from '../../employees/bank-accounts';

/**
 * The file that somebody uploads at the bank. What is wrong here pays the wrong account or the wrong amount, so nothing is put right in
 * silence: a line that does not fit stops the whole file. No database here, and no number of an account in any text.
 */
export type FileLine = { name: string; holder: string; account: string; ifsc: string; amount: Prisma.Decimal; reference: string; employeeCode: string };
type Column = {
  name: string;
  /** `no`: the place of the line, from 1 on. */
  value: (line: FileLine, no: number) => string | number | Prisma.Decimal;
  /** What the bank takes, and what is said of a person whose cell is something else. */
  allowed?: RegExp;
  say?: (person: string, value: string) => string;
};
export type Layout = { name: string; version: number; columns: Column[] };

const IFSC = /^[A-Z]{4}0[A-Z0-9]{6}$/;
const wrongIfsc = (person: string) => `The IFSC code of ${person} is not complete. It looks like HDFC0000123.`;

/** Says which sign it is. Some cannot be seen, and a phone types another apostrophe, so the name looks right. */
function wrongName(person: string, name: string): string {
  const whose = `The name on the account of ${person}`;
  const at = name.search(/[^\p{L}\p{M}\p{N} .'&()/-]/u);
  if (at < 0) return name ? `${whose} has to begin with a letter or a digit.` : `${whose} is empty.`;
  const sign = String.fromCodePoint(name.codePointAt(at)!);
  const which = /[\p{C}\p{Z}]/u.test(sign) ? `a sign that cannot be seen, behind "${name.slice(0, at)}"` : `the sign ${sign}`;
  return `${whose} has ${which}. A bank file cannot hold it, so enter the name without it.`;
}

/**
 * No bank has given us its form yet, so these are the columns that every one of them asks for. There is no line for the debit and no
 * total below: either could be read as one payment more. NEFT takes any amount, on every day.
 */
export const GENERAL: Layout = {
  name: 'GENERAL', version: 1,
  columns: [
    { name: 'No', value: (_, no) => no },
    {
      // It never begins with a sign that a spreadsheet runs, and a comma would move the cells of a CSV file.
      name: 'Name on the account', value: ({ holder }) => normalizeSpaces(holder), allowed: /^[\p{L}\p{N}][\p{L}\p{M}\p{N} .'&()/-]*$/u, say: wrongName,
    },
    { name: 'Account number', value: ({ account }) => account, allowed: /^[A-Za-z0-9]{4,30}$/, say: (person) => `The account number of ${person} has other signs than letters and digits.` },
    { name: 'IFSC', value: ({ ifsc }) => ifsc, allowed: IFSC, say: wrongIfsc },
    { name: 'Amount', value: ({ amount }) => amount },
    { name: 'How', value: () => 'NEFT' },
    { name: 'Our reference', value: ({ reference }) => reference },
    { name: 'Employee number', value: ({ employeeCode }) => employeeCode },
  ],
};
/** As it is kept with the file. */
export const layoutName = ({ name, version }: Layout): string => `${name} ${version}`;

/** Why a person cannot stand in a file, as far as it can be said without opening the number. Null: nothing is wrong. */
export function whyNotInFile(person: string, account: AccountFacts | null): string | null {
  if (!account || (!account.sealed && !account.holder && !account.ifsc)) return `${person} has no bank account here.`;
  if (!account.sealed) return `The account number of ${person} is missing.`;
  if (!account.holder) return `The name on the account of ${person} is missing.`;
  if (!account.ifsc) return `The IFSC code of ${person} is missing.`;
  return IFSC.test(account.ifsc) ? null : wrongIfsc(person);
}

/** Every cell that a bank would not take. `at`: which line, from 0 on. */
export const wrongCells = ({ columns }: Layout, lines: readonly FileLine[]): { at: number; text: string }[] =>
  lines.flatMap((line, at) => columns.flatMap(({ value, allowed, say }) => (allowed && !allowed.test(String(value(line, at + 1))) ? [{ at, text: say!(line.name, String(value(line, at + 1))) }] : [])));

/** Nobody can be paid by a file that breaks one of these. Each was asked before, so this is a fault of ours and no answer to a person. */
function assertSound(layout: Layout, lines: readonly FileLine[]) {
  const isSound = lines.length > 0 && !wrongCells(layout, lines).length
    && lines.every(({ amount }) => amount.gt(0) && amount.decimalPlaces() <= 2)
    // The same person twice.
    && new Set(lines.map(({ reference }) => reference)).size === lines.length;
  if (!isSound) throw new Error('This bank file must not be made');
}

/** In Excel an amount is a number and every other cell but the first is text, so an account keeps its zeros. In CSV an amount has two decimals. */
export function bankFile(layout: Layout, format: 'xlsx' | 'csv', lines: readonly FileLine[]): Buffer {
  assertSound(layout, lines);
  const cell = (value: string | number | Prisma.Decimal) => {
    if (!Prisma.Decimal.isDecimal(value)) return value;
    return format === 'xlsx' ? value.toNumber() : value.toFixed(2);
  };
  const table: Table = { columns: layout.columns.map(({ name }) => name), rows: lines.map((line, at) => layout.columns.map(({ value }) => cell(value(line, at + 1)))) };
  return format === 'xlsx' ? xlsxOf(table, 'Salaries', { staysText: true }) : csvOf(table);
}
