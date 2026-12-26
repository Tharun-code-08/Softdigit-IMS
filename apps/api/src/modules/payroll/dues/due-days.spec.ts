import { payMonth } from '../month-pay';
import { formatDay, parseDay } from '../pay-lines';
import { dueNextMonth, incomeTaxDue, lateCutDue, professionalTaxDue, welfareFundDue } from './due-days';

describe('PF and ESI', () => {
  const due = (year: number, month: number, day = 15) => formatDay(dueNextMonth(payMonth(year, month), day));

  it('are due on a day of the next month, also after the end of the year', () => {
    expect(due(2026, 11)).toBe('2026-12-15');
    expect(due(2026, 12)).toBe('2027-01-15');
    expect(due(2027, 1)).toBe('2027-02-15');
  });

  it('are due on the last day of a month that does not have the day', () => {
    expect([due(2027, 1, 31), due(2028, 1, 31), due(2027, 3, 31)]).toEqual(['2027-02-28', '2028-02-29', '2027-04-30']);
  });
});

describe('income tax on pay', () => {
  const due = (year: number, month: number) => formatDay(incomeTaxDue(payMonth(year, month), { day: 7, march: '04-30' }));

  it('is due on a day of the month after the payment', () => {
    expect([due(2026, 12), due(2027, 2), due(2027, 4)]).toEqual(['2027-01-07', '2027-03-07', '2027-05-07']);
  });

  it('has a later day for what is paid in March', () => expect(due(2027, 3)).toBe('2027-04-30'));
});

describe('professional tax', () => {
  const due = (start: string, ...payBy: string[]) => formatDay(professionalTaxDue(parseDay(start), { payBy }));

  it('is due at the end of the half-year or before it, as the place wants', () => {
    expect([due('2026-04-01', '09-30', '03-31'), due('2026-10-01', '09-30', '03-31')]).toEqual(['2026-09-30', '2027-03-31']);
    expect([due('2026-04-01', '09-15', '02-15'), due('2026-10-01', '09-15', '02-15')]).toEqual(['2026-09-15', '2027-02-15']);
  });

  it('takes the last day of February as it is in that year', () => {
    expect([due('2026-10-01', '09-30', '02-29'), due('2027-10-01', '09-30', '02-29')]).toEqual(['2027-02-28', '2028-02-29']);
  });

  it('is due so many days after the pay when that came later than usual', () => {
    expect([lateCutDue(parseDay('2027-03-05'), { days: 15 }), lateCutDue(parseDay('2027-12-20'), { days: 15 })].map(formatDay)).toEqual(['2027-03-20', '2028-01-04']);
  });

  it('knows only the two half-years', () => {
    expect(() => due('2026-07-01', '09-30', '03-31')).toThrow('A half-year begins on 1 April or 1 October.');
    expect(() => due('2026-04-02', '09-30', '03-31')).toThrow(RangeError);
  });
});

describe('the welfare fund', () => {
  it('is due after the month it is taken from', () => {
    expect(formatDay(welfareFundDue(2026, { month: 12, payBy: '01-31' }))).toBe('2027-01-31');
    expect(formatDay(welfareFundDue(2026, { month: 6, payBy: '07-31' }))).toBe('2026-07-31');
  });
});
