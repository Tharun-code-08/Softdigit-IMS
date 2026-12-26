import type { RosterHoliday } from '../../hr-setup/roster-day';
import { formatDay, parseDay } from '../pay-lines';
import { monthStart } from '../pay-months';
import { payDue } from './pay-day';

const holiday = (date: string, ...shopIds: string[]): RosterHoliday => ({ date: parseDay(date), name: 'Festival', allShops: !shopIds.length, shopIds });
const due = (month: string, payDay = 5, holidays: RosterHoliday[] = [], shopId: string | null = 'main') => formatDay(payDue(monthStart(month), payDay, holidays, shopId));

describe('the day on which the pay of a month is due', () => {
  it('is the chosen day of the next month, also after December', () => {
    expect([due('2026-12'), due('2027-01')]).toEqual(['2027-01-05', '2027-02-05']);
  });

  it('is the day before when it is a Sunday', () => {
    expect([due('2027-08'), due('2027-11')]).toEqual(['2027-09-04', '2027-12-04']);
  });

  it('is no holiday of the shop', () => {
    const onThe4th = (...shopIds: string[]) => due('2027-08', 5, [holiday('2027-09-04', ...shopIds)]);
    expect([onThe4th(), onThe4th('main', 'second'), onThe4th('second')]).toEqual(['2027-09-03', '2027-09-03', '2027-09-04']);
    // Without a default shop only a holiday for all shops counts.
    expect([holiday('2027-02-05'), holiday('2027-02-05', 'second')].map((one) => due('2027-01', 5, [one], null))).toEqual(['2027-02-04', '2027-02-05']);
  });

  it('can lie in the month itself', () => {
    expect([1, 2, 3].map((payDay) => due('2027-04', payDay, [holiday('2027-05-01')]))).toEqual(['2027-04-30', '2027-04-30', '2027-05-03']);
  });
});
