import { Prisma } from '@prisma/client';
import { PAY_LAW } from '../../hr-settings/law-rows.testing';
import { CHENNAI, MADURAI, shopIn, shopsIn } from '../month/month.testing';
import { formatDay, parseDay } from '../pay-lines';
import { monthStart } from '../pay-months';
import { coverSpan } from './covers';
import type { TaxCompany, TaxPlace } from './professional-tax';
import { decidableHalfYears, openTaxIn, type ViewedPerson } from './tax-view';

const D = (amount: number) => new Prisma.Decimal(amount);
const person = (more: Partial<ViewedPerson> = {}): ViewedPerson => ({
  id: 'asha', name: 'Asha Rao', status: 'ACTIVE', isActive: true, joiningDate: parseDay('2024-03-04'), exitDate: null, homeShops: [], isFree: false, notPaidFrom: null, choices: [], totals: null, finishedTax: [], ...more,
});
const company = (firstMonth: string, place: TaxPlace): TaxCompany => ({ law: PAY_LAW, firstMonth: monthStart(firstMonth), defaultShopId: place.id, shops: shopsIn(shopIn(place)) });

/** What the list and a run ask for on a day, and the half-years on the page of the person. */
function shown(who: ViewedPerson, of: TaxCompany, day: string) {
  const today = parseDay(day);
  const span = coverSpan(of.firstMonth, today);
  const open = openTaxIn(who, of, span, today);
  return { open: open && `${open.open} ${formatDay(open.halfYear)}`, page: decidableHalfYears(who, of, span, today).map(({ halfYear }) => formatDay(halfYear)) };
}

describe('whatever is asked for can be decided on the page of the person', () => {
  const totals: ViewedPerson['totals'] = { firstMonth: monthStart('2027-02'), pay: D(85_500), payWithoutBonus: D(85_500), lastYearPay: D(114_000), ptFirstHalf: null, ptSecondHalf: D(0) };

  it.each<[string, Partial<ViewedPerson>, TaxPlace]>([
    ['JOINED_LATER', { joiningDate: parseDay('2026-11-18') }, MADURAI], ['NO_INCOME', {}, MADURAI], ['CONFIRM', { totals }, CHENNAI],
  ])('after a start in February, on 5 April, while March is a draft: %s', (what, more, place) => {
    expect(shown(person(more), company('2027-02', place), '2027-04-05')).toEqual({ open: `${what} 2026-10-01`, page: ['2027-04-01', '2026-10-01'] });
  });

  it('also the half-year before that of the last month', () => {
    const { open, page } = shown(person(), company('2027-01', MADURAI), '2028-04-05');
    expect([open, page]).toEqual(['NO_INCOME 2027-04-01', ['2028-04-01', '2027-10-01', '2027-04-01']]);
  });

  it('is nothing for somebody whom the payroll does not pay', () => {
    expect(shown(person({ notPaidFrom: monthStart('2026-12') }), company('2027-01', CHENNAI), '2027-01-20')).toEqual({ open: null, page: [] });
  });
});
