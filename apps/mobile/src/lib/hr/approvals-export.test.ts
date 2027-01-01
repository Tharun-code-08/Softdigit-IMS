import { describe, expect, it } from 'vitest';
import { checkOut, correction, decided, extraLine, leave, newPhone } from './approval-fixtures';
import { decidedFile, exportPeriod, openFile } from './approvals-export';
import { attendanceExported, recordOf } from './export-record';

const today = '2026-12-23';
/** Without the mark in front, line by line. Only for files without a break inside a cell. */
const rowsOf = (content: string) => content.slice(1).split('\r\n');

describe('the file', () => {
  it('has what waits, with the columns of the website', () => {
    const { name, content } = openFile('WAITING', [leave({ onlyOwner: true })], { today, hasExtra: false });
    expect(name).toBe('approvals-2026-12-23.csv');
    const [head, row] = rowsOf(content);
    expect(head).toBe('Employee number,Name,Shop,What,Day,Details,Waiting since,Waits for,Only the Owner can decide');
    expect(row).toBe('EMP-1,Asha Rao,Main shop,Leave,Mon 28 Dec 2026,"Casual leave, 28 to 30 Dec 2026\nTakes 3 days, 1 unpaid. Balance: 2 now, 0 after\n“Family visit”","22 Dec 2026, 10:00","Meena, HR",Yes');
  });

  it('has the minutes only for a company with extra time, and never says that the own time is for the Owner', () => {
    const { content } = openFile('WAITING', [extraLine({ onlyOwner: true })], { today, hasExtra: true });
    expect(rowsOf(content)[0]).toMatch(/,Extra time in minutes$/);
    expect(content).toMatch(/,No,120$/);
  });

  it('has a name of its own for what managers have and for what was decided', () => {
    expect(openFile('MANAGERS', [], { today, hasExtra: false }).name).toBe('approvals-managers-2026-12-23.csv');
    const { name, content } = decidedFile([decided({ kind: 'NEW_PHONE', decision: 'SIGNED_OUT', date: null, request: null, phoneName: '=1+1', by: null })], today);
    expect(name).toBe('approvals-decided-2026-12-23.csv');
    expect(rowsOf(content)).toEqual([
      'Employee number,Name,Shop,What,Day,Decision,Details,Decided by,Decided at',
      `EMP-1,Asha Rao,Main shop,New phone,,Signed out,'=1+1,A former user,"22 Dec 2026, 10:00"`,
    ]);
  });
});

describe('what the server writes down', () => {
  it('counts each person once, from the first day that can wait', () => {
    expect(recordOf(exportPeriod('WAITING', today), [correction(), newPhone(), checkOut()])).toEqual({ from: '2026-11-01', to: today, people: 2 });
    expect(recordOf(exportPeriod('DECIDED', today), [decided()])).toEqual({ from: '2026-11-23', to: today, people: 1 });
  });

  it('covers the oldest day of the file, but no more than the server takes', () => {
    expect(recordOf(exportPeriod('DECIDED', today), [decided({ date: '2026-08-03' })]).from).toBe('2026-08-03');
    expect(recordOf(exportPeriod('WAITING', today), [correction({ date: '2020-01-01' })]).from).toBe('2025-11-19');
  });

  it('is sent for any list of attendance, also one without days', () => {
    expect(attendanceExported({ from: '2026-12-01', to: '2026-12-31', shopId: 's1' }, [{ employeeId: 'e1' }, { employeeId: 'e1', date: null }])).toEqual({
      path: '/attendance/exported', body: { from: '2026-12-01', to: '2026-12-31', people: 1, shopId: 's1' },
    });
  });
});
