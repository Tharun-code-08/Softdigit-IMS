import { describe, expect, it } from 'vitest';
import { checkedAgain, problemLines, type CheckedFile, type ImportRow } from './import-file';

const rows: ImportRow[] = [
  { row: 1, name: null, employeeCode: null, problems: [{ column: 'Shop', code: 'COLUMN_MISSING', text: 'This column is missing.', kind: 'ERROR' }] },
  { row: 7, name: 'Priya Raman', employeeCode: 'EMP-00042', problems: [
    { column: 'Joining day', code: 'BAD_DATE', text: 'Type a date as day/month/year, such as 24/12/2026.', kind: 'ERROR' },
    { column: null, code: 'SAME_NAME', text: 'Somebody has this name already.', kind: 'WARNING' },
  ] },
  { row: 8, name: null, employeeCode: null, problems: [{ column: 'Name', code: 'NAME_MISSING', text: 'Type a name.', kind: 'ERROR' }] },
];

describe('the problems of a file', () => {
  it('stand one below the other, each with where it is', () => {
    expect(problemLines(rows, false).map(({ where }) => where)).toEqual(['The whole file, Shop', 'Row 7, Priya Raman, Joining day', 'Row 7, Priya Raman', 'Row 8, No name, Name']);
    expect(problemLines(rows, true).map(({ kind }) => kind)).toEqual(['ERROR', 'ERROR', 'ERROR']);
    expect(new Set(problemLines(rows, false).map(({ id }) => id)).size).toBe(4);
  });
});

describe('a save that found something changed', () => {
  const checked: CheckedFile = { checked: 'a'.repeat(64), people: 2, errors: 1, warnings: 0, rows };
  const refusal = (code: string, details?: object) => ({ response: { status: 409, data: { success: false, error: { code, message: 'Look at the new result.', details } } } });

  it('brings the new result', () => {
    expect(checkedAgain(refusal('CHECK_AGAIN', { checked }))).toEqual(checked);
  });

  it('is told from every other refusal', () => {
    for (const error of [refusal('KEY_USED', { checked }), refusal('CHECK_AGAIN'), refusal('CHECK_AGAIN', { checked: 'x' }), new Error('x'), null]) expect(checkedAgain(error)).toBeNull();
  });
});
