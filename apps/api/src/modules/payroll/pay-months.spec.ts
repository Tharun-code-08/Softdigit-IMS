import { parseDay } from './pay-lines';
import { checkedPayMonth, firstOpenMonth, halfYearEnd, halfYearStart, methodOf, monthInWords, monthsLater, monthStart, monthText, setupMonth } from './pay-months';

describe('a month of pay', () => {
  it('is its first day, and is shown like this', () => {
    expect(monthStart('2027-01')).toEqual(parseDay('2027-01-01'));
    expect(monthText(parseDay('2027-01-31'))).toBe('2027-01');
    expect(monthInWords(parseDay('2027-01-01'))).toBe('January 2027');
  });

  it('counts on over the end of the year, from any day', () => {
    expect([0, 1, 6, 12].map((count) => monthText(monthsLater(parseDay('2026-12-31'), count)))).toEqual(['2026-12', '2027-01', '2027-06', '2027-12']);
  });

  it('can be the first one of the new payroll from October 2026 to 12 months after this one', () => {
    const today = parseDay('2026-12-24');
    for (const month of ['2026-10', '2027-01', '2027-12']) expect(checkedPayMonth('firstMonth', month, today)).toEqual(monthStart(month));
    const refusal = { status: 400, response: { message: 'Choose a month from October 2026 to December 2027.', details: { field: 'firstMonth' } } };
    for (const month of ['2026-09', '2028-01', '2027-13', '2027', 'January']) expect(() => checkedPayMonth('firstMonth', month, today)).toThrow(expect.objectContaining(refusal));
  });

  it('is not before the first month, or the one in which somebody joins', () => {
    const [today, joins] = [parseDay('2026-12-24'), parseDay('2027-02-15')];
    const check = (month: string, ...notBefore: (Date | null)[]) => () => checkedPayMonth('month', month, today, ...notBefore);
    const from = (month: string) => expect.objectContaining({ status: 400, response: { message: `Choose a month from ${month} to December 2027.`, details: { field: 'month' } } });
    expect(check('2027-02', monthStart('2027-01'), joins)()).toEqual(monthStart('2027-02'));
    expect(check('2027-01', monthStart('2027-01'), joins)).toThrow(from('February 2027'));
    expect(check('2026-12', monthStart('2027-01'), null)).toThrow(from('January 2027'));
    expect(check('2026-09', null, parseDay('2020-01-15'))).toThrow(from('October 2026'));
  });

  it.each([
    ['2026-09-30', '2026-04-01'], ['2026-10-01', '2026-10-01'], ['2026-12-31', '2026-10-01'], ['2027-01-31', '2026-10-01'], ['2027-03-31', '2026-10-01'], ['2027-04-01', '2027-04-01'],
  ])('%s is in the half-year from %s on', (day, start) => expect(halfYearStart(parseDay(day))).toEqual(parseDay(start)));

  it.each([
    ['2026-09-30', '2026-09-30'], ['2026-10-01', '2027-03-31'], ['2027-01-31', '2027-03-31'], ['2027-03-31', '2027-03-31'], ['2027-04-01', '2027-09-30'],
  ])('the half-year of %s ends on %s', (day, end) => expect(halfYearEnd(parseDay(day))).toEqual(parseDay(end)));

  it.each([
    ['2027-01-01', '2027-01'], ['2027-01-10', '2027-01'], ['2027-01-11', '2027-02'], ['2026-12-28', '2027-01'],
  ])('while there is no start, Pay setup is on %s about %s', (today, month) => expect(monthText(setupMonth(null, parseDay(today)))).toBe(month));

  it.each([
    ['2026-12-28', '2027-02'], ['2027-02-01', '2027-02'], ['2027-02-28', '2027-02'], ['2027-03-01', '2027-03'], ['2027-05-31', '2027-05'],
  ])('with a start in February 2027 it is on %s about %s', (today, month) => expect(monthText(setupMonth(monthStart('2027-02'), parseDay(today)))).toBe(month));

  it('is the first one without a finished run, from the first month of the new payroll on', () => {
    const firstOpen = (...finished: string[]) => monthText(firstOpenMonth(monthStart('2027-01'), finished.map(monthStart)));
    expect([firstOpen(), firstOpen('2027-01'), firstOpen('2027-02'), firstOpen('2027-01', '2027-02', '2027-04')]).toEqual(['2027-01', '2027-02', '2027-01', '2027-03']);
  });

  it('is of the new payroll from the first month on, and of the one before without a first month', () => {
    const methods = (firstMonth: Date | null) => ['2026-12', '2027-01', '2027-02'].map((month) => methodOf(monthStart(month), firstMonth));
    expect(methods(monthStart('2027-01'))).toEqual(['SIMPLE', 'FULL', 'FULL']);
    expect(methods(null)).toEqual(['SIMPLE', 'SIMPLE', 'SIMPLE']);
  });
});
