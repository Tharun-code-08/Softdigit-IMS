import * as XLSX from 'xlsx';
import { formatDay } from '../pay-lines';
import { monthStart } from '../pay-months';
import { totalsColumns, totalsSpan } from './totals-span';
import { totalsTemplate } from './totals-template';

const span = (month: string) => {
  const { from, until, lastYear, fields } = totalsSpan(monthStart(month));
  return { from: from && formatDay(from), until: formatDay(until), lastYear: [formatDay(lastYear.from), formatDay(lastYear.to)], fields };
};
const PAY = ['pay', 'payWithoutBonus', 'incomeTax'];

describe('the time that opening totals are about', () => {
  it('goes from April to the month before the first one', () => {
    expect(span('2027-01')).toEqual({ from: '2026-04-01', until: '2026-12-31', lastYear: ['2025-04-01', '2026-03-31'], fields: [...PAY, 'ptFirstHalf', 'ptSecondHalf', 'lastYearPay'] });
    expect(span('2027-06')).toEqual({ from: '2027-04-01', until: '2027-05-31', lastYear: ['2026-04-01', '2027-03-31'], fields: [...PAY, 'ptFirstHalf', 'lastYearPay'] });
  });

  it('has a half-year of professional tax only when it began before', () => {
    expect(span('2027-10').fields).toEqual([...PAY, 'ptFirstHalf', 'lastYearPay']);
    expect(span('2027-11').fields).toEqual([...PAY, 'ptFirstHalf', 'ptSecondHalf', 'lastYearPay']);
  });

  it('is only the year before when the first month is an April', () => {
    expect(span('2027-04')).toEqual({ from: null, until: '2027-03-31', lastYear: ['2026-04-01', '2027-03-31'], fields: ['lastYearPay'] });
  });
});

describe('the columns of the file', () => {
  const names = (month: string) => totalsColumns(monthStart(month)).map(({ name }) => name);

  it('name the months', () => {
    expect(names('2027-01')).toEqual([
      'Employee number', 'Name', 'Salary from April to December 2026', 'Of it without bonus and gratuity', 'Income tax taken from it',
      'Professional tax April to September 2026', 'Professional tax October 2026 to March 2027', 'Salary from April 2025 to March 2026 without bonus and gratuity',
    ]);
    expect(names('2027-05')[2]).toBe('Salary of April 2027');
    expect(names('2027-03')[2]).toBe('Salary from April 2026 to February 2027');
    expect(names('2027-04')).toEqual(['Employee number', 'Name', 'Salary from April 2026 to March 2027 without bonus and gratuity']);
  });

  it('the file says that an empty cell leaves what is saved', () => {
    const { Sheets } = XLSX.read(totalsTemplate(monthStart('2027-01'), []), { type: 'buffer' });
    const about = new Map(XLSX.utils.sheet_to_json<string[]>(Sheets['How to'], { header: 1 }).map(([name, text]) => [name, text]));
    expect(about.get('Income tax taken from it')).toBe('The income tax that was taken from these salaries. An empty cell leaves what is saved, and is 0 when nothing is.');
    expect(about.get('Professional tax April to September 2026')).toMatch(/Leave it empty when you do not know it\. An empty cell leaves what is saved\.$/);
    expect(about.get('Name')).toBe('Only for you to read.');
  });

  it('say which salaries belong to them', () => {
    const [, , pay] = totalsColumns(monthStart('2027-01'));
    expect(pay).toMatchObject({ field: 'pay', about: 'The salaries of April to December 2026, also when December is paid in January. Not the salary of March 2026, paid in April.' });
    expect(totalsColumns(monthStart('2027-05'))[2].about).toBe('The salary of April 2027, also when it is paid in May. Not the salary of March 2027, paid in April.');
  });
});
