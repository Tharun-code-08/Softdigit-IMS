import { isEmail } from 'class-validator';
import { shownNumber, type SheetCell } from '../../common/spreadsheets/first-sheet';
import { isPan } from '../employees/employee-secrets';
import { same } from './import-columns';

/** What each kind of cell means. A cell that cannot be used as it stands says why, and what to do. */
export class CellProblem extends Error {
  constructor(readonly code: string, message: string) {
    super(message);
  }
}

export type CellReader<T> = (cell: SheetCell) => T;

/** Text of one line. A date here is a number that Excel took for one, such as 12-24. */
export const textUpTo = (most: number): CellReader<string> => (cell) => linesUpTo(most)({ ...cell, text: cell.text.replace(/\s+/g, ' ') });
/** The same with line breaks, for an address. */
export const linesUpTo = (most: number): CellReader<string> => ({ kind, text }) => {
  if (kind === 'day') throw new CellProblem('NOT_TEXT', 'Excel made a date of this. Type it as text.');
  if (text.length > most) throw new CellProblem('TOO_LONG', `Use at most ${most} characters.`);
  return text;
};

/** An employee number. A number in Excel can look like more than it holds, and people type what they see. */
export const codeUpTo = (most: number): CellReader<string> => (cell) => {
  const shown = shownNumber(cell);
  if (shown !== cell.text) throw new CellProblem('NOT_TEXT', `Excel shows ${shown.slice(0, most)} here, but the cell holds ${cell.text}. Type it as text.`);
  return textUpTo(most)(cell);
};

const LONGEST_WORD = 100;
/** One of the words of the template, whatever its capital letters. */
export const oneOf = <T>(words: Record<string, T>): CellReader<T> => ({ text }) => {
  const [labels, typed] = [Object.keys(words), text.length > LONGEST_WORD ? null : same(text)];
  const found = labels.find((label) => same(label) === typed);
  if (found === undefined) throw new CellProblem('UNKNOWN_WORD', `Type ${labels.slice(0, -1).join(', ')} or ${labels.at(-1)}.`);
  return words[found];
};

function realDay(year: number, month: number, day: number): Date | null {
  const date = new Date(Date.UTC(year, month - 1, day));
  return year >= 1900 && date.getUTCMonth() === month - 1 && date.getUTCDate() === day ? date : null;
}

/** A date cell, or 24/12/2026, 24-12-2026, 2026-12-24. The day always stands before the month. */
export const dayOf: CellReader<Date> = ({ kind, text }) => {
  const local = kind === 'text' ? /^(\d{1,2})[/-](\d{1,2})[/-](\d{4})$/.exec(text) : null;
  const sorted = kind === 'number' ? null : /^(\d{4})-(\d{2})-(\d{2})$/.exec(text);
  const day = local ? realDay(Number(local[3]), Number(local[2]), Number(local[1])) : sorted && realDay(Number(sorted[1]), Number(sorted[2]), Number(sorted[3]));
  if (!day) throw new CellProblem('BAD_DATE', 'Type a date as day/month/year, such as 24/12/2026.');
  return day;
};

/** Digits. Excel drops a zero at the front of a number, so a number counts only with all its digits. */
const digitsOf = (cell: SheetCell, lengths: readonly number[], wrong: string): string => {
  if (cell.kind === 'text') {
    const digits = cell.text.replace(/[\s-]/g, '');
    if (!/^\d+$/.test(digits) || !lengths.includes(digits.length)) throw new CellProblem('BAD_NUMBER', wrong);
    return digits;
  }
  if (cell.kind === 'number' && (!/^\d+$/.test(cell.text) || cell.text.length > Math.max(...lengths))) throw new CellProblem('BAD_NUMBER', wrong);
  if (cell.kind !== 'number' || !lengths.includes(cell.text.length)) throw new CellProblem('NOT_TEXT', 'Type this as text. A zero at the front may be missing.');
  return cell.text;
};
export const digits = (length: number, wrong: string): CellReader<string> => (cell) => digitsOf(cell, [length], wrong);

const BAD_MOBILE = 'Type an Indian mobile number with 10 digits.';
/** 10 digits of an Indian mobile number, whatever stands in front. */
export const mobileOf: CellReader<string> = (cell) => {
  const typed = cell.kind === 'text' ? cell.text.replace(/[\s()-]/g, '') : digitsOf(cell, [10, 12], BAD_MOBILE);
  const mobile = /^(?:\+?91|0)?([6-9]\d{9})$/.exec(typed)?.[1];
  if (!mobile) throw new CellProblem('BAD_MOBILE', BAD_MOBILE);
  return mobile;
};

export const emailOf: CellReader<string> = ({ text }) => {
  if (!isEmail(text)) throw new CellProblem('BAD_EMAIL', 'Type an email address, such as name@example.com.');
  return text.toLowerCase();
};

export const panOf: CellReader<string> = ({ text }) => {
  const pan = text.replace(/\s/g, '').toUpperCase();
  if (!isPan(pan)) throw new CellProblem('BAD_PAN', 'Type five letters, four digits and a letter.');
  return pan;
};

/** The day of a year later or earlier; 29 February becomes 1 March. */
export const inYears = (day: Date, years: number) => new Date(Date.UTC(day.getUTCFullYear() + years, day.getUTCMonth(), day.getUTCDate()));
