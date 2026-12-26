import * as XLSX from 'xlsx';
import { csvOf, fileName, xlsxOf } from '../../common/spreadsheets/table-file';
import { at, INDIA } from './attendance.testing';
import { clockIn, htmlOf, resultText, tableOf, type Heading } from './report-file';
import type { DayLine, PersonLine, ReportDay } from './report-lines';

const person = { employeeId: 'e1', name: 'Asha Rao', employeeCode: 'EMP-1', designation: 'Cashier', shop: { id: 's1', name: 'Main shop' } };
const totals: PersonLine = { ...person, present: 20.5, absent: 1.5, leave: 0, unpaidLeave: 1, off: 4, holiday: 1, open: 2, late: 3, lateMinutes: 42, workedMinutes: 9720, closed: 1, waiting: 2 };
const day = (more: Partial<ReportDay> = {}): ReportDay => ({
  date: '2026-12-24', state: 'DONE', first: 'PRESENT', second: 'PRESENT', kind: 'SHIFT', holiday: null, checkIn: at('24 09:22').toISOString(), checkOut: at('24 18:04').toISOString(), closedAt: null,
  lateMinutes: 22, workedMinutes: 458, leave: null, waiting: false, corrected: false, shift: { id: 'g', name: 'General', starts: '09:00', ends: '18:00', restFrom: null, restTo: null }, ...more,
});
const line = (more: Partial<ReportDay> = {}, who = person): DayLine => ({ ...who, day: day(more) });
const heading: Heading = { company: 'Rao & Sons', report: 'late', from: '2026-12-01', to: '2026-12-24', shop: null, search: null, made: '2026-12-25 10:00' };

describe('the table', () => {
  it('attendance: the numbers of each person', () => {
    const { columns, rows } = tableOf({ report: 'attendance', lines: [totals, { ...totals, shop: null }] }, INDIA);
    expect(Object.fromEntries(columns.map((name, c) => [name, rows[0][c]]))).toEqual({
      'Employee number': 'EMP-1', Name: 'Asha Rao', Shop: 'Main shop', Present: 20.5, Absent: 1.5, 'On leave': 0, 'Unpaid leave': 1, 'Days off': 4, Holidays: 1, 'No result yet': 2,
      'Days late': 3, 'Minutes late': 42, 'Minutes worked': 9720, 'Closed automatically': 1, 'Waiting for HR': 2,
    });
    expect(rows[1][2]).toBe('');
  });

  it('late: the day with both marks', () => {
    const { columns, rows } = tableOf({ report: 'late', lines: [line({ checkOut: null, closedAt: at('24 18:00').toISOString(), waiting: true })] }, INDIA);
    expect(Object.fromEntries(columns.map((name, c) => [name, rows[0][c]]))).toEqual({
      'Employee number': 'EMP-1', Name: 'Asha Rao', Shop: 'Main shop', Date: '2026-12-24', Shift: 'General, 09:00 to 18:00', 'Minutes late': 22, In: '09:22', Out: '', 'Closed automatically at': '18:00',
      Result: 'Present', 'Waiting for HR': 'Yes', 'Corrected by HR': 'No',
    });
  });

  it('absent: whole and half days', () => {
    const none = { checkIn: null, checkOut: null, lateMinutes: 0 };
    const { columns, rows } = tableOf({ report: 'absent', lines: [line({ ...none, first: 'ABSENT', second: 'ABSENT', shift: null }), line({ second: 'ABSENT' }), line({ first: 'UNPAID_LEAVE', second: 'ABSENT', corrected: true })] }, INDIA);
    const at = (name: string) => rows.map((row) => row[columns.indexOf(name)]);
    expect(at('Days absent')).toEqual([1, 0.5, 0.5]);
    expect(at('Result')).toEqual(['Absent', 'First half present, second half absent', 'First half unpaid leave, second half absent']);
    expect(at('Shift')[0]).toBe('');
    expect(at('In')).toEqual(['', '09:22', '09:22']);
    expect(at('Corrected by HR')).toEqual(['No', 'No', 'Yes']);
  });
});

it('a day without a result has the word of its state', () => {
  const open = (state: ReportDay['state']) => resultText({ state, first: null, second: null });
  expect(resultText({ state: 'DONE', first: 'LEAVE', second: null })).toBe('First half on leave, second half no shift');
  expect([open('WORKING'), open('NOT_COMPLETE'), open('TO_BE_MARKED'), open('DONE')]).toEqual(['In', 'Not complete', 'To be marked by HR', 'No shift']);
});

it('times are those of the clocks of the company, with the date when it is another one', () => {
  const clock = clockIn(INDIA);
  expect([clock('2026-12-24', at('24 21:58').toISOString()), clock('2026-12-24', at('25 06:05').toISOString()), clock('2026-12-24', null)]).toEqual(['21:58', '06:05, 25 Dec', '']);
  expect(clockIn('Asia/Dubai')('2026-12-24', at('24 09:22').toISOString())).toBe('07:52');
});

describe('the file', () => {
  const risky = { ...person, name: '=HYPERLINK("x")', employeeCode: '007' };
  const table = tableOf({ report: 'late', lines: [line(), line({ lateMinutes: 5 }, risky)] }, INDIA);

  it('csv: opens in Excel with every letter, and holds no formula', () => {
    const text = csvOf(tableOf({ report: 'late', lines: [line({}, { ...person, name: 'ஆஷா' }), line({}, risky)] }, INDIA)).toString('utf8');
    const [head, first, second] = text.split('\r\n');
    expect(head.startsWith('\uFEFF"Employee number","Name"')).toBe(true);
    expect(first).toContain('"ஆஷா"');
    expect(second).toContain(`"'=HYPERLINK(""x"")"`);
  });

  it('xlsx: numbers can be added up, and words stay words', () => {
    const book = XLSX.read(xlsxOf(table, 'Late report'), { type: 'buffer' });
    expect(book.SheetNames).toEqual(['Late report']);
    const sheet = book.Sheets['Late report'];
    expect(XLSX.utils.sheet_to_json(sheet, { header: 1, defval: '' })).toEqual([table.columns, ...table.rows]);
    expect([sheet.A3, sheet.B3].map(({ t, v, f }: XLSX.CellObject) => [t, v, f])).toEqual([['s', '007', undefined], ['s', '=HYPERLINK("x")', undefined]]);
    const late = sheet[XLSX.utils.encode_cell({ r: 1, c: table.columns.indexOf('Minutes late') })] as XLSX.CellObject;
    expect([late.t, late.v]).toEqual(['n', 22]);
  });

  it('a report without a line has its columns', () => {
    const empty = tableOf({ report: 'attendance', lines: [] }, INDIA);
    expect(csvOf(empty).toString('utf8').trim().split('\r\n')).toHaveLength(1);
    expect(XLSX.utils.sheet_to_json(XLSX.read(xlsxOf(empty, 'Attendance report'), { type: 'buffer' }).Sheets['Attendance report'], { header: 1 })).toEqual([empty.columns]);
    expect(htmlOf(empty, heading)).toContain('Nothing to show for this period.');
  });

  it('pdf: says what it is about, and shows nothing as code', () => {
    const html = htmlOf(tableOf({ report: 'late', lines: [line({}, { ...person, name: '<script>x</script>' })] }, INDIA), { ...heading, shop: 'Main <1>', search: '"a"' });
    for (const text of ['Rao &amp; Sons', 'Late report', '1 December 2026 to 24 December 2026', 'Main &lt;1&gt;', 'Search: &quot;a&quot;', 'Made on 2026-12-25 10:00', '&lt;script&gt;x&lt;/script&gt;', '<td class="n">22</td>']) expect(html).toContain(text);
    expect(html).not.toContain('<script>');
    expect(htmlOf(table, heading)).toContain('All shops');
  });

  it('has a name with the period', () => {
    expect(fileName('absent', new Date('2026-12-01'), new Date('2026-12-24'), 'xlsx')).toBe('absent-2026-12-01-to-2026-12-24.xlsx');
  });
});
