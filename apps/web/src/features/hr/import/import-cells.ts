import type { CellObject } from 'xlsx';
import type * as Excel from 'xlsx';

/** A cell that cannot be used as it stands. */
export class CellProblem extends Error {
  constructor(readonly code: string, message: string) { super(message); }
}

const iso = (year: number, month: number, day: number) => {
  const date = new Date(Date.UTC(year, month - 1, day));
  const real = date.getUTCFullYear() === year && date.getUTCMonth() === month - 1 && date.getUTCDate() === day;
  return real ? date.toISOString().slice(0, 10) : null;
};

/** Text of a cell without outer spaces, or empty. */
export function textOf(cell: CellObject | undefined): string {
  if (!cell || cell.t === 'z') return '';
  if (cell.t === 'e' || (cell.f && cell.v === undefined)) throw new CellProblem('BAD_CELL', 'This cell has an error in it. Type the value itself.');
  return String(cell.v ?? '').trim();
}

/** A date cell, or 24/12/2026, 24-12-2026, 2026-12-24. The day always stands before the month. */
export function dayOf(cell: CellObject | undefined, excel: typeof Excel): string {
  const text = textOf(cell);
  if (!text) return '';
  let day: string | null = null;
  if (cell!.t === 'n') {
    const date = excel.SSF.is_date(String(cell!.z ?? '')) ? excel.SSF.parse_date_code(Number(cell!.v)) : null;
    day = date && iso(date.y, date.m, date.d);
  } else {
    const local = /^(\d{1,2})[/-](\d{1,2})[/-](\d{4})$/.exec(text);
    const sorted = /^(\d{4})-(\d{2})-(\d{2})$/.exec(text);
    if (local) day = iso(Number(local[3]), Number(local[2]), Number(local[1]));
    else if (sorted) day = iso(Number(sorted[1]), Number(sorted[2]), Number(sorted[3]));
  }
  if (!day) throw new CellProblem('BAD_DATE', 'Type a date as day/month/year, such as 24/12/2026.');
  return day;
}

/** Digits. Excel drops a zero at the front of a number, so a number cell counts only with all its digits. */
export function digitsOf(cell: CellObject | undefined, lengths: readonly number[], wrong: string): string {
  const text = textOf(cell);
  if (!text) return '';
  if (cell!.t === 'n') {
    const digits = Number(cell!.v).toFixed(0);
    if (digits.length > Math.max(...lengths)) throw new CellProblem('BAD_NUMBER', wrong);
    if (!lengths.includes(digits.length)) throw new CellProblem('NOT_TEXT', 'Type this as text. A zero at the front may be missing.');
    return digits;
  }
  const digits = text.replace(/[\s-]/g, '');
  if (!/^\d+$/.test(digits) || !lengths.includes(digits.length)) throw new CellProblem('BAD_NUMBER', wrong);
  return digits;
}

const BAD_MOBILE = 'Type an Indian mobile number with 10 digits.';
/** 10 digits of an Indian mobile number, whatever stands in front. */
export function mobileOf(cell: CellObject | undefined): string {
  if (cell?.t === 'n') return mobile(digitsOf(cell, [10, 12], BAD_MOBILE));
  return mobile(textOf(cell).replace(/[\s()-]/g, ''));
}
function mobile(text: string): string {
  if (!text) return '';
  const digits = /^(?:\+?91|0)?([6-9]\d{9})$/.exec(text)?.[1];
  if (!digits) throw new CellProblem('BAD_MOBILE', BAD_MOBILE);
  return digits;
}
