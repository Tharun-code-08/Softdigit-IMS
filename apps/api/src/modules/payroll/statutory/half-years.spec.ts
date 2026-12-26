import { formatDay, parseDay } from '../pay-lines';
import { cutMonth, taxYearStart } from './half-years';

it.each([['2027-03-31', '2026-04-01'], ['2027-04-01', '2027-04-01'], ['2027-12-31', '2027-04-01'], ['2028-01-01', '2027-04-01']])('%s is in the tax year from %s on', (day, start) => {
  expect(formatDay(taxYearStart(parseDay(day)))).toBe(start);
});

it('the tax of a half-year is taken from the pay of a month in it, also in the next calendar year', () => {
  const cut = (halfYear: string, months: number[]) => formatDay(cutMonth(parseDay(halfYear), months));
  expect([cut('2026-10-01', [8, 1]), cut('2027-04-01', [8, 1])]).toEqual(['2027-01-01', '2027-08-01']);
  expect([cut('2026-10-01', [4, 12]), cut('2027-04-01', [4, 12])]).toEqual(['2026-12-01', '2027-04-01']);
});
