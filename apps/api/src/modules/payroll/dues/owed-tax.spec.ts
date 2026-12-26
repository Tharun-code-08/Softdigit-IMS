import { parseDay } from '../pay-lines';
import { monthStart, monthText } from '../pay-months';
import { dueCut } from './owed-tax';

/** The tax of October 2026 to March 2027, which is taken from the pay of January. */
const cutWith = (months: Record<string, boolean>, { joined = '2024-03-04', left, first = '2026-10' }: { joined?: string; left?: string; first?: string } = {}) => {
  const paid = Object.entries(months).map(([month, hasPay]) => ({ month: monthStart(month), hasPay }));
  const cut = dueCut({ joiningDate: parseDay(joined), exitDate: left ? parseDay(left) : null }, paid, monthStart('2027-01'), monthStart(first));
  return cut && [monthText(cut.month), cut.isLate];
};

describe('the month whose pay the tax has to come from', () => {
  it('is the month of the cut, also when somebody has moved it, and nothing is owed before', () => {
    expect(cutWith({ '2026-12': true, '2027-01': true, '2027-02': true })).toEqual(['2027-01', false]);
    expect(cutWith({ '2026-11': true, '2026-12': true })).toBeNull();
  });

  it('is the first month with pay after it for somebody who had none then', () => {
    expect(cutWith({ '2026-12': true, '2027-01': false })).toBeNull();
    expect(cutWith({ '2026-12': true, '2027-01': false, '2027-03': true, '2027-02': false })).toEqual(['2027-03', true]);
    expect(cutWith({ '2027-02': true }, { joined: '2027-02-08' })).toEqual(['2027-02', true]);
  });

  it('is the last pay of somebody who leaves before it', () => {
    expect(cutWith({ '2026-10': true, '2026-11': true }, { left: '2026-11-20' })).toEqual(['2026-11', false]);
    expect(cutWith({ '2026-10': true }, { left: '2026-11-20' })).toBeNull();
  });

  it('is not called late when only the payroll of before knows whether there was pay', () => {
    expect(cutWith({ '2027-02': true }, { first: '2027-02' })).toEqual(['2027-02', false]);
    expect(cutWith({ '2027-02': true }, { first: '2027-02', joined: '2027-02-08' })).toEqual(['2027-02', true]);
  });
});
