import { Prisma } from '@prisma/client';
import { PAY_LAW } from '../../hr-settings/law-rows.testing';
import { CHENNAI, MADURAI, shopIn, shopsIn } from '../month/month.testing';
import { formatDay, parseDay } from '../pay-lines';
import { monthStart } from '../pay-months';
import { coverSpan } from './covers';
import { halfYearTax, takenByOwner, type TaxCompany, type TaxPlace } from './professional-tax';
import { decidableHalfYears, openTaxIn, shownHalfYear, type ViewedPerson } from './tax-view';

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

describe("a half-year of which a run of the Owner's took something", () => {
  const totals: ViewedPerson['totals'] = { firstMonth: monthStart('2027-01'), pay: D(162_000), payWithoutBonus: D(162_000), lastYearPay: D(216_000), ptFirstHalf: null, ptSecondHalf: null };
  const month = (name: string, tax = 0, ofOwner = false) => ({ month: monthStart(name), ptIncome: D(18_000), taxablePay: D(18_000), tax: D(tax), taxBefore: D(0), ofOwner });
  const of = company('2027-01', MADURAI);
  const listed = (who: ViewedPerson, day: string, isOwner: boolean) => decidableHalfYears(who, of, coverSpan(monthStart(day.slice(0, 7)), parseDay(day)), parseDay(day), isOwner).map(({ halfYear }) => formatDay(halfYear));

  it('is in the list of nobody but the Owner, as long as a rest could be taken', () => {
    const shownAgain = person({ totals, finishedTax: [month('2027-01', 690, true)] });
    expect([true, false].map((isOwner) => listed(shownAgain, '2027-02-05', isOwner))).toEqual([['2026-10-01'], []]);
    const inApril = { ...shownAgain, finishedTax: [...shownAgain.finishedTax, month('2027-02'), month('2027-03')] };
    expect([true, false].map((isOwner) => listed(inApril, '2027-04-05', isOwner))).toEqual([['2027-04-01', '2026-10-01'], ['2027-04-01']]);
    // Nothing is left of it.
    expect(listed({ ...inApril, finishedTax: [month('2027-01', 1_250, true), month('2027-02'), month('2027-03')] }, '2027-04-05', true)).toEqual(['2027-04-01']);
  });

  const today = parseDay('2027-02-05');
  const runOf = () => 'own-1';
  const shownTo = (who: ViewedPerson, halfYear: string, isOwner: boolean) => shownHalfYear(who, of, halfYearTax(who, of, parseDay(halfYear))!, today, { isOwner, nameOf: () => 'Suganya', runOf: isOwner ? runOf : () => null, ownTook: (day) => takenByOwner(who, day) });

  it('says what the rule gives and what was taken, and with which pay a rest comes once the Owner has chosen it', () => {
    const who = person({ totals, finishedTax: [month('2027-01', 690, true)] });
    expect(shownTo(who, '2026-10-01', true)).toMatchObject({ settled: true, ownTook: '690.00', amount: 1_250, taken: '690.00', chosen: false, open: null, takenWith: null, canTakeBack: false });
    const choice = { id: 'c', companyId: 'co', employeeId: 'asha', halfYear: parseDay('2026-10-01'), amount: 1_250, proposed: null, notBefore: null, reason: 'As told', enteredById: 'u', enteredAt: today, byOwner: true };
    expect(shownTo({ ...who, choices: [choice] }, '2026-10-01', true)).toMatchObject({ amount: 1_250, taken: '690.00', chosen: true, takenWith: '2027-02', canTakeBack: true, by: 'Suganya' });
  });

  it('what an own run took is there for the Owner while the pay is hidden too, and for nobody else', () => {
    const hidden = person({ totals, withOwner: true, finishedTax: [month('2027-01', 690)] });
    const shownFor = (isOwner: boolean) => shownHalfYear(hidden, of, halfYearTax(hidden, of, parseDay('2026-10-01'))!, today, { isOwner, nameOf: () => '', runOf, ownTook: () => D(690) });
    expect([shownFor(true).ownTook, shownFor(true).settled, shownFor(false).ownTook]).toEqual(['690.00', undefined, undefined]);
  });

  it('nor does anybody else see a choice of the Owner, or is asked', () => {
    const choice = { id: 'c', companyId: 'co', employeeId: 'asha', halfYear: parseDay('2026-10-01'), amount: 0, proposed: 930, notBefore: null, reason: 'Pays elsewhere', enteredById: 'u', enteredAt: today, byOwner: true };
    const who = person({ choices: [choice] });
    expect([true, false].map((isOwner) => listed(who, '2027-02-05', isOwner))).toEqual([['2026-10-01'], []]);
    expect(openTaxIn(who, of, coverSpan(monthStart('2027-02'), today), today)).toBeNull();
    expect(shownTo(who, '2026-10-01', true)).toMatchObject({ settled: true, ownTook: '0.00', amount: 0, chosen: true });
  });

  it('the month that it holds leads the Owner to the own run, and others nowhere', () => {
    const since = person({ totals, finishedTax: [month('2027-01', 1_250, true), month('2027-02'), month('2027-03')] });
    const asked = { open: 'NO_INCOME', why: 'Worked out with months that the Owner has.' };
    expect([true, false].map((isOwner) => shownTo(since, '2027-04-01', isOwner))).toMatchObject([{ ...asked, link: '/hr/payroll/runs/own-1' }, { ...asked, link: null }]);
    expect(shownTo(since, '2027-04-01', false)).not.toHaveProperty('settled');
  });

  it('what is above the most for the year because of it is told to nobody else', () => {
    // 1,400 for April to September and 1,100 of the 1,250 for October to March.
    const who = person({ totals: { ...totals, firstMonth: monthStart('2027-04') }, finishedTax: [month('2027-08', 1_400, true), month('2028-01', 1_100)] });
    const here = company('2027-04', MADURAI);
    const taken = [true, false].map((isOwner) => shownHalfYear(who, here, halfYearTax(who, here, parseDay('2027-10-01'))!, parseDay('2028-02-05'), { isOwner, nameOf: () => '', runOf, ownTook: (day) => takenByOwner(who, day) }).taken);
    expect(taken).toEqual(['1100.00', null]);
  });
});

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
