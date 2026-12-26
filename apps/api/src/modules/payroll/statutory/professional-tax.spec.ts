import { Prisma } from '@prisma/client';
import { PAY_LAW } from '../../hr-settings/law-rows.testing';
import { CHENNAI, MADURAI, shopIn, shopsIn, taxPlace, VILLAGE } from '../month/month.testing';
import { monthOf } from '../month-pay';
import { formatDay, parseDay } from '../pay-lines';
import { monthStart, monthText } from '../pay-months';
import { amountDue, bandAmount, checkedTaxChoice, dueWith, type FinishedTax, halfYearTax, isCutByOwner, isEverLookedAt, isSettled, lastYearIncome, laterMonths, moveThatStays, openTax, type SentTax, takenNext, type TaxChoice, type TaxCompany, taxOfMonth, type TaxPerson, type TaxPlace, type TaxShop } from './professional-tax';

const D = (amount: number) => new Prisma.Decimal(amount);
const [OCTOBER, APRIL] = [parseDay('2026-10-01'), parseDay('2027-04-01')];

/** ₹18,000 a month: ₹1,250 in a town. */
const LAST_YEAR = 216_000;
type Known = { last?: number | null; pay?: number; first?: number | null; second?: number | null };
const totals = (firstMonth: string, { last = LAST_YEAR, pay = 162_000, first = null, second = null }: Known = {}): TaxPerson['totals'] => {
  const amount = (value: number | null) => (value === null ? null : D(value));
  return { firstMonth: monthStart(firstMonth), pay: D(pay), payWithoutBonus: D(pay), lastYearPay: amount(last), ptFirstHalf: amount(first), ptSecondHalf: amount(second) };
};
/** Somebody who has worked here for years, with opening totals for January 2027. */
const person = (more: Partial<TaxPerson> = {}): TaxPerson => ({
  id: 'asha', name: 'Asha Rao', status: 'ACTIVE', isActive: true, joiningDate: parseDay('2024-03-04'), exitDate: null, homeShops: [], isFree: false, notPaidFrom: null, choices: [], totals: totals('2027-01'), finishedTax: [], ...more,
});
const company = (firstMonth = '2027-01', place: TaxPlace | null = MADURAI, ...others: TaxShop[]): TaxCompany => {
  const shop = shopIn(place);
  return { law: PAY_LAW, firstMonth: monthStart(firstMonth), defaultShopId: shop.id, shops: shopsIn(shop, ...others) };
};
const choice = (amount: number | null, more: Partial<TaxChoice> = {}): TaxChoice => ({ halfYear: OCTOBER, amount, proposed: null, notBefore: null, ...more });
/** Finished payslips of these months, without a tax. */
const finished = (months: string[], income = 0, more: Partial<FinishedTax> = {}): FinishedTax[] => months.map((month) => ({ month: monthStart(month), ptIncome: D(income), taxablePay: D(income), tax: D(0), taxBefore: D(0), ...more }));

/** What is taken for each half-year, or what has to be decided first. */
function taken(who: TaxPerson, of: TaxCompany, month: string, runEnd?: string): string[] {
  const tax = taxOfMonth(who, of, monthOf(monthStart(month)), runEnd ? monthStart(runEnd) : undefined);
  if ('open' in tax) return [`${tax.open.open} ${monthText(tax.open.halfYear)}`];
  return [
    ...tax.takes.map((take) => `${take.amount} for ${monthText(take.tax.halfYear)}`), ...tax.notTaken.map(({ amount, yearly }) => `${amount} above ${yearly}`), ...tax.moved.map(({ amount, to }) => `${amount} moved to ${monthText(to)}`),
  ];
}

/** What only the Owner is told about a month. */
function told(who: TaxPerson, of: TaxCompany, month: string): string[] {
  const tax = taxOfMonth(who, of, monthOf(monthStart(month)));
  return 'open' in tax ? [tax.open.why] : tax.forOwner.map((one) => [one.about, ...('amount' in one ? [one.amount] : []), ...('byOwner' in one ? [one.byOwner] : [])].join(' '));
}

it.each([[21_000, 0], [21_001, 135], [30_000, 135], [30_001, 315], [45_001, 690], [60_000, 690], [60_001, 1_025], [75_000, 1_025], [75_001, 1_250]])('an income of %d in half a year is %d in a town', (income, amount) => {
  expect(bandAmount(income, [21_000, 30_000, 45_000, 60_000, 75_000], [0, 135, 315, 690, 1025, 1250])).toBe(amount);
});

describe('what a half-year costs', () => {
  const costs = (place: TaxPlace, last: number, more: Partial<TaxPerson> = {}) => halfYearTax(person({ totals: totals('2027-01', { last }), ...more }), company('2027-01', place), OCTOBER)!;

  it('goes by half of the pay of the tax year before; in Chennai and in a village it is only proposed', () => {
    expect(costs(MADURAI, 114_000)).toMatchObject({ income: 57_000, amount: 690, proposal: null, open: null, why: '₹57,000 in half of April 2025 to March 2026: ₹690 in Madurai.' });
    expect(costs(CHENNAI, 114_000)).toMatchObject({
      amount: null, proposal: 930, open: 'CONFIRM',
      why: '₹57,000 in half of April 2025 to March 2026: ₹930 by the rule of the towns. Chennai describes the income in another way, so somebody has to look at it.',
    });
    expect(costs(VILLAGE, 114_000)).toMatchObject({ amount: null, proposal: 300, open: 'CONFIRM' });
    expect(costs(MADURAI, LAST_YEAR)).toMatchObject({ income: 108_000, amount: 1_250 });
    expect(costs(MADURAI, 42_001)).toMatchObject({ income: 21_001, amount: 135 });
  });

  it('is asked when nobody knows the pay of that year', () => {
    expect(costs(MADURAI, 0, { totals: null })).toMatchObject({ income: null, amount: null, open: 'NO_INCOME', why: 'The pay of April 2025 to March 2026 is not known.' });
    // Those are for another first month.
    expect(costs(MADURAI, 0, { totals: totals('2027-02') }).open).toBe('NO_INCOME');
  });

  it('is asked for somebody who joined after its first day, and what HR chose counts, also 0', () => {
    const joiningDate = parseDay('2026-11-18');
    const of = (choices: TaxChoice[]) => costs(MADURAI, 0, { joiningDate, choices });
    expect(of([])).toMatchObject({ amount: null, proposal: null, open: 'JOINED_LATER', why: 'Joined on 18 November 2026. The tax is owed where somebody works on 1 October 2026: say what this person pays here.' });
    expect(of([choice(0)])).toMatchObject({ amount: 0, open: null, chosen: true, why: 'HR chose ₹0.' });
    expect(of([choice(135)])).toMatchObject({ amount: 135, open: null });
    expect(costs(MADURAI, LAST_YEAR, { joiningDate: OCTOBER })).toMatchObject({ open: 'NO_INCOME' });
  });

  it('a yes counts only for the amount that was proposed then', () => {
    const accepted = (amount: number, proposed: number) => costs(CHENNAI, 114_000, { choices: [choice(amount, { proposed })] });
    expect(accepted(930, 930)).toMatchObject({ amount: 930, open: null, why: '₹57,000 in half of April 2025 to March 2026: ₹930 by the rule of the towns.' });
    expect(accepted(425, 930)).toMatchObject({ amount: 425, why: '₹57,000 in half of April 2025 to March 2026: ₹930 by the rule of the towns. HR chose ₹425.' });
    expect(accepted(830, 830)).toMatchObject({ amount: null, proposal: 930, open: 'CONFIRM' });
  });

  it('what HR picked while the pay was not known stays, and says what the rule gives now', () => {
    expect(costs(MADURAI, LAST_YEAR, { choices: [choice(690)] })).toMatchObject({ amount: 690, open: null, why: "HR chose ₹690. By last year's pay it is ₹1,250 now." });
  });

  it('is owed where the person works on the first day of the half-year', () => {
    const moved = person({ homeShops: [{ validFrom: null, shopId: 'Madurai' }, { validFrom: parseDay('2026-11-01'), shopId: 'Chennai' }] });
    expect(halfYearTax(moved, company('2027-01', MADURAI, shopIn(CHENNAI)), OCTOBER)?.place?.name).toBe('Madurai');
    expect(halfYearTax({ ...moved, joiningDate: parseDay('2026-11-02') }, company('2027-01', MADURAI, shopIn(CHENNAI)), OCTOBER)?.place?.name).toBe('Chennai');
  });

  it('needs a place in Tamil Nadu with amounts that hold on that day', () => {
    const why = (of: TaxCompany, halfYear = OCTOBER) => { const tax = halfYearTax(person(), of, halfYear)!; return [tax.open, tax.why]; };
    expect(why(company('2027-01', null))).toEqual(['PLACE', 'T. Nagar has no town or village yet.']);
    const hosur = shopIn(MADURAI, { id: 'hosur', name: 'Hosur Road', state: 'KA' });
    expect(why({ ...company(), defaultShopId: 'hosur', shops: shopsIn(hosur) })).toEqual(['PLACE', 'Hosur Road is outside Tamil Nadu, and only its rules are known here.']);
    expect(why({ ...company(), defaultShopId: null })).toEqual(['PLACE', 'Nobody has chosen the shop of people without one yet.']);
    expect(why(company('2027-01', taxPlace('Chennai', 'CHENNAI', CHENNAI.rates[0].amounts, '2027-04-01')))).toEqual(['PLACE', 'Nobody has confirmed the amounts of Chennai for the half-year from 1 October 2026.']);
    // Nobody has said the state: as in Tamil Nadu.
    expect(halfYearTax(person(), { ...company(), shops: shopsIn(shopIn(MADURAI, { state: null })) }, OCTOBER)).toMatchObject({ amount: 1_250, open: null });
    // Amounts hold until others are confirmed.
    expect(halfYearTax(person({ finishedTax: finished(['2027-01', '2027-02', '2027-03'], 18_000) }), company(), APRIL)).toMatchObject({ amount: 1_250, open: null });
  });

  it('is nothing for somebody who is free, or does not work here in it', () => {
    for (const more of [{ isFree: true }, { joiningDate: APRIL }, { exitDate: parseDay('2026-09-30') }]) expect(halfYearTax(person(more), company(), OCTOBER)).toBeNull();
  });
});

describe('the income of the year before, once it has months of this payroll', () => {
  const joined = person({ joiningDate: parseDay('2026-06-01'), totals: totals('2027-01', { last: null, pay: 91_000 }) });
  const months = ['2027-01', '2027-02', '2027-03'];

  it('is what was paid before the first month and the finished payslips since', () => {
    const all = { ...joined, finishedTax: finished(months, 13_000, { tax: D(230) }) };
    expect(lastYearIncome(all, company(), APRIL)).toBe(65_000);
    expect(taken(all, company(), '2027-08')).toEqual(['1025 for 2027-04']);
  });

  it("a month that a run of the Owner's holds tells nothing, so somebody has to choose", () => {
    const since = person({ finishedTax: [...finished(['2027-01'], 40_000, { ofOwner: true, tax: D(1_250) }), ...finished(['2027-02', '2027-03'], 18_000)] });
    expect(halfYearTax(since, company(), APRIL)).toMatchObject({ income: null, open: 'NO_INCOME', settled: false, missing: monthStart('2027-01'), why: 'Worked out with months that the Owner has.', taken: D(0) });
    expect(taken(since, company(), '2027-08')).toEqual(['NO_INCOME 2027-04']);
    expect(taken({ ...since, choices: [choice(690, { halfYear: APRIL })] }, company(), '2027-08')).toEqual(['690 for 2027-04']);
  });

  it('is not known while a month is not finished, or nobody has entered what was paid before', () => {
    const two = { ...joined, finishedTax: finished(months.slice(0, 2), 13_000, { tax: D(345) }) };
    expect(halfYearTax(two, company(), APRIL)).toMatchObject({ income: null, open: 'NO_INCOME', why: 'The pay of March 2027 is not finished yet.' });
    expect(lastYearIncome({ ...two, exitDate: parseDay('2027-02-28') }, company(), APRIL)).toBe(58_500);
    expect(lastYearIncome({ ...two, notPaidFrom: monthStart('2027-03') }, company(), APRIL)).toBe(58_500);
    expect(lastYearIncome({ ...joined, totals: null, finishedTax: finished(months, 13_000) }, company(), APRIL)).toBeNull();
    expect(lastYearIncome({ ...joined, joiningDate: monthStart('2027-01'), totals: null, finishedTax: finished(months, 13_000) }, company(), APRIL)).toBe(19_500);
  });
});

describe("a half-year of which a run of the Owner's took something", () => {
  const owners = (tax: number, month = '2027-01', income = 40_000) => finished([month], income, { tax: D(tax), ofOwner: true });
  const ofOwner = (amount: number, more: Partial<TaxChoice> = {}) => choice(amount, { byOwner: true, ...more });
  const FEBRUARY = parseDay('2027-02-05');

  it('is settled: it asks nothing and takes no rest by itself', () => {
    const shown = person({ finishedTax: owners(690) });
    expect(isSettled(shown, OCTOBER)).toBe(true);
    expect(['2027-02', '2027-04'].map((month) => taken(shown, company(), month))).toEqual([[], []]);
    expect(openTax(shown, company(), monthStart('2027-02'), monthStart('2027-03'))).toBeNull();
    expect(takenNext(shown, company(), OCTOBER, FEBRUARY)).toBeNull();
    // For the Owner: what the rule gives and what was taken.
    expect(halfYearTax(shown, company(), OCTOBER)).toMatchObject({ amount: 1_250, chosen: false, isDue: false, open: null, taken: D(690), settled: true });
    // The Owner is told of the rest until they decide, also in the next half-year.
    expect(['2027-02', '2027-04'].map((month) => told(shown, company(), month))).toEqual([['REST 560'], ['REST 560']]);
    expect(told({ ...shown, choices: [ofOwner(690)] }, company(), '2027-02')).toEqual([]);
    // One of which it took nothing goes on as every other.
    const untouched = person({ finishedTax: owners(0) });
    expect([isSettled(untouched, OCTOBER), taken(untouched, company(), '2027-02')]).toEqual([false, ['1250 for 2026-10']]);
  });

  it('asks nothing either where somebody would have to decide', () => {
    // The amount of Chennai is another one since, and the choice was for the one of before.
    const chennai = person({ totals: totals('2027-01', { last: 114_000 }), finishedTax: owners(690), choices: [choice(690, { proposed: 690 })] });
    expect(taken(chennai, company('2027-01', CHENNAI), '2027-02')).toEqual([]);
    expect(halfYearTax(chennai, company('2027-01', CHENNAI), OCTOBER)).toMatchObject({ amount: 690, chosen: false, proposal: null, open: null, why: "HR chose ₹690. By last year's pay it is ₹930 now." });
    expect(taken(person({ joiningDate: parseDay('2026-11-18'), totals: null, finishedTax: owners(690) }), company(), '2027-02')).toEqual([]);
    expect(taken(person({ finishedTax: owners(690) }), company('2027-01', null), '2027-02')).toEqual([]);
    // Shown on 1 September, after August took it.
    const months = ['2027-01', '2027-02', '2027-03', '2027-04', '2027-05', '2027-06', '2027-07'];
    const september = person({ finishedTax: [...months.flatMap((month) => owners(month === '2027-01' ? 1_250 : 0, month, 18_000)), ...owners(690, '2027-08', 18_000)] });
    expect(taken(september, company(), '2027-09')).toEqual([]);
    // 1,62,000 before the first month and three times 18,000, by half.
    expect(halfYearTax(september, company(), APRIL)).toMatchObject({ income: 108_000, amount: 1_250, open: null, taken: D(690), settled: true });
  });

  it('gives a rest only for an amount that the Owner has chosen, once and without its numbers', () => {
    const shown = (...choices: TaxChoice[]) => person({ finishedTax: owners(690), choices });
    // Of HR, and one that only moves the tax.
    for (const other of [choice(1_250), choice(null, { byOwner: true, notBefore: monthStart('2027-02') })]) expect(taken(shown(other), company(), '2027-02')).toEqual([]);
    const chosen = shown(ofOwner(1_025, { proposed: 930 }));
    expect(taken(chosen, company(), '2027-02')).toEqual(['335 for 2026-10']);
    expect(taxOfMonth(chosen, company(), monthOf(monthStart('2027-02')))).toMatchObject({ takes: [{ untold: true }] });
    expect(halfYearTax(chosen, company(), OCTOBER)?.why).toBe("The Owner chose ₹1,025. By last year's pay it is ₹1,250 now.");
    expect(taken({ ...chosen, finishedTax: [...chosen.finishedTax, ...finished(['2027-02'], 18_000, { tax: D(335) })] }, company(), '2027-03')).toEqual([]);
  });

  it('also when it is chosen in the next half-year, or moved there', () => {
    const until = (month: string, ...choices: TaxChoice[]) => person({ finishedTax: [...owners(690), ...finished(['2027-02', '2027-03', '2027-04'].filter((one) => one < month), 18_000)], choices });
    expect(taken(until('2027-04', ofOwner(1_250)), company(), '2027-04')).toEqual(['560 for 2026-10']);
    const moved = until('2027-05', ofOwner(1_250, { notBefore: monthStart('2027-05') }));
    expect([taken(moved, company(), '2027-04'), taken(moved, company(), '2027-05')]).toEqual([[], ['560 for 2026-10']]);
    // The Owner can take the choice back, and then there is no rest.
    expect(moveThatStays(moved, company(), OCTOBER, parseDay('2027-05-05'))).toBeNull();
  });

  it('in Chennai the Owner is told of the rest by what is proposed now', () => {
    const chennai = company('2027-01', CHENNAI);
    const low = (took: number, ...choices: TaxChoice[]) => person({ totals: totals('2027-01', { last: 114_000 }), finishedTax: owners(took), choices });
    // 930 are proposed. A yes to 690 was for another proposal, whoever gave it.
    for (const byOwner of [true, false]) {
      const before = low(690, choice(690, { proposed: 690, byOwner }));
      expect([taken(before, chennai, '2027-02'), told(before, chennai, '2027-02'), told(before, chennai, '2027-04')]).toEqual([[], ['REST 240'], ['REST 240']]);
    }
    expect(told(low(690), chennai, '2027-02')).toEqual(['REST 240']);
    // Another amount than this very proposal, and what the Owner has chosen since.
    expect(told(low(425, choice(425, { proposed: 930 })), chennai, '2027-02')).toEqual([]);
    expect(told(low(690, ofOwner(690)), chennai, '2027-02')).toEqual([]);
  });

  it('is chosen among the amounts of the place, also in a town, with a reason', () => {
    const shown = person({ finishedTax: owners(690) });
    const check = (more: Partial<SentTax>, who = shown, place: TaxPlace | null = MADURAI) => checkedTaxChoice(who, company('2027-01', place), OCTOBER, { amount: null, notBefore: null, reason: 'As told', ...more }, FEBRUARY);
    expect(check({ amount: 1_250 })).toEqual({ amount: 1_250, proposed: null, notBefore: null });
    expect(() => check({ amount: 1_250, reason: null })).toThrow('Write why.');
    expect(() => check({ amount: 900 })).toThrow('Choose one of the amounts of Madurai.');
    // What was taken, when the place has other amounts since.
    const other = taxPlace('Madurai', 'TOWN', [0, 135, 315, 700, 1025, 1400]);
    expect(check({ amount: 690 }, shown, other)).toEqual({ amount: 690, proposed: null, notBefore: null });
    expect(() => check({ amount: 1_250 }, shown, other)).toThrow('Choose one of the amounts of Madurai.');
    expect(() => check({ notBefore: monthStart('2027-03') })).toThrow('Choose an amount.');
    expect(() => check({ amount: 0 }, shown, null)).toThrow('T. Nagar has no town or village yet.');
    expect(check({}, { ...shown, choices: [ofOwner(1_250)] })).toBeNull();
  });

  it('leaves its part of the most for the tax year, and nobody is told what cut the other half-year', () => {
    // 1,400 of April to September, so 1,100 are left of 2,500.
    const of = company('2027-04');
    const who = person({ totals: totals('2027-04'), finishedTax: owners(1_400, '2027-08') });
    const january = taxOfMonth(who, of, monthOf(monthStart('2028-01')));
    expect(january).toMatchObject({ takes: [{ amount: D(1_100), untold: true }], notTaken: [] });
    const after = { ...who, finishedTax: [...who.finishedTax, ...finished(['2028-01'], 18_000, { tax: D(1_100) })] };
    expect(taken(after, of, '2028-02')).toEqual([]);
    const tax = halfYearTax(after, of, parseDay('2027-10-01'))!;
    expect([tax.settled, amountDue(tax), isCutByOwner(after, of, tax)]).toEqual([false, D(150), true]);
    // With room for all of it the line says everything.
    const low = { ...who, finishedTax: owners(690, '2027-08') };
    expect(taxOfMonth(low, of, monthOf(monthStart('2028-01')))).toMatchObject({ takes: [{ amount: D(1_250), untold: false }] });
    expect(isCutByOwner(low, of, halfYearTax(low, of, parseDay('2027-10-01'))!)).toBe(false);
  });

  it('stays so while the own run is a draft, and what that takes still counts as taken', () => {
    const draft = (month = '2027-01') => owners(690, month).map((one) => ({ ...one, isDraft: true, isLastWay: true }));
    const back = person({ finishedTax: draft() });
    // Also for HR's run of the same month, which has him now.
    for (const month of ['2027-01', '2027-02']) expect([taken(back, company(), month), told(back, company(), month)]).toEqual([[], ['DRAFT']]);
    // 690 and 560 are 1,250.
    const chosen = person({ finishedTax: [...finished(['2027-02'], 18_000, { tax: D(560) }), ...draft()], choices: [ofOwner(1_250)] });
    expect([taken(chosen, company(), '2027-03'), told(chosen, company(), '2027-03')]).toEqual([[], ['DRAFT']]);
    // A rest that is chosen waits too, because what the draft takes is not final.
    const early = person({ finishedTax: draft(), choices: [ofOwner(1_250)] });
    expect([taken(early, company(), '2027-02'), told(early, company(), '2027-02')]).toEqual([[], ['DRAFT']]);
    expect(taken({ ...early, finishedTax: owners(690) }, company(), '2027-02')).toEqual(['560 for 2026-10']);
    // It is not forgotten in the next half-year.
    const inApril = { ...back, finishedTax: [...finished(['2027-02', '2027-03'], 18_000), ...draft()] };
    expect([taken(inApril, company(), '2027-04'), told(inApril, company(), '2027-04')]).toEqual([[], ['DRAFT']]);
    expect(halfYearTax(inApril, company(), APRIL)).toMatchObject({ open: 'NO_INCOME', why: 'Worked out with months that the Owner has.' });
    // A month that the run of HR can still take is that of HR, whatever the draft holds.
    const ofHr = { ...inApril, finishedTax: inApril.finishedTax.map((one) => ({ ...one, isLastWay: false })) };
    expect(halfYearTax(ofHr, company(), APRIL)).toMatchObject({ open: 'NO_INCOME', missing: monthStart('2027-01'), why: 'The pay of January 2027 is not finished yet.' });
    // A finished payslip of the month says what it brought, and not the draft beside it.
    const both = person({ finishedTax: [...finished(['2027-01', '2027-02', '2027-03'], 18_000, {}), ...draft().map((one) => ({ ...one, tax: D(0) }))] });
    expect(halfYearTax(both, company(), APRIL)).toMatchObject({ income: 108_000, open: null });
  });

  it('is settled by the choice alone as well, also by 0', () => {
    const by = (choices: TaxChoice[], more: Partial<TaxPerson> = {}) => person({ choices, ...more });
    const nothing = by([ofOwner(0, { proposed: 930 })], { totals: null });
    expect([isSettled(nothing, OCTOBER), taken(nothing, company('2027-01', CHENNAI), '2027-01'), told(nothing, company('2027-01', CHENNAI), '2027-01')]).toEqual([true, [], []]);
    // No own run has taken anything, so the run of HR goes by the choice, and the Owner reads that.
    const amount = by([ofOwner(690)]);
    expect([taken(amount, company(), '2027-01'), told(amount, company(), '2027-01')]).toEqual([['690 for 2026-10'], ['CHOICE']]);
    const over = { ...amount, finishedTax: finished(['2027-01'], 18_000, { tax: D(690) }) };
    expect([taken(over, company(), '2027-02'), told(over, company(), '2027-02')]).toEqual([[], []]);
    // Only moved: the rule gives the amount, and where it gives none the Owner has to say it.
    const moved = by([choice(null, { byOwner: true, notBefore: monthStart('2027-02') })]);
    expect(['2027-01', '2027-02'].map((month) => taken(moved, company(), month))).toEqual([[], ['1250 for 2026-10']]);
    expect([taken(moved, company('2027-01', CHENNAI), '2027-02'), told(moved, company('2027-01', CHENNAI), '2027-02')]).toEqual([[], ['CHOICE']]);
    // Nor does it where the rule needs the pay of a month that the Owner has.
    const months = ['2027-02', '2027-03', '2027-04', '2027-05', '2027-06', '2027-07', '2027-08'];
    const ownPay = by([choice(null, { halfYear: APRIL, byOwner: true, notBefore: monthStart('2027-09') })], { finishedTax: [...owners(1_250, '2027-01', 90_000), ...finished(months, 18_000)] });
    expect([taken(ownPay, company(), '2027-09'), told(ownPay, company(), '2027-09')]).toEqual([[], ['CHOICE']]);
    // Nobody has said what was taken before the first month.
    const unsaid = by([ofOwner(930)], { totals: totals('2027-02', { last: 114_000 }) });
    expect([taken(unsaid, company('2027-02', CHENNAI), '2027-02'), told(unsaid, company('2027-02', CHENNAI), '2027-02')]).toEqual([[], ['CHOICE']]);
    // While the Owner pays the person it is a choice as every other.
    const hidden = by([ofOwner(930, { proposed: 930 })], { withOwner: true, totals: totals('2027-01', { last: 114_000 }) });
    expect([isSettled(hidden, OCTOBER), taken(hidden, company('2027-01', CHENNAI), '2027-01')]).toEqual([false, ['930 for 2026-10']]);
  });

  it('a run of HR of a month before it keeps what it took itself', () => {
    // Of 1,250 the own February took 250.
    const later = person({ finishedTax: owners(250, '2027-02') });
    expect([taken(later, company(), '2027-01'), told(later, company(), '2027-01')]).toEqual([['1000 for 2026-10'], ['EARLIER 1000 250']]);
    expect(taxOfMonth(later, company(), monthOf(monthStart('2027-01')))).toMatchObject({ takes: [{ untold: true }], notTaken: [] });
    expect(taken(later, company(), '2027-03')).toEqual([]);
    // Whatever the Owner has moved since.
    expect(taken({ ...later, choices: [ofOwner(1_250, { notBefore: monthStart('2027-03') })] }, company(), '2027-01')).toEqual(['1000 for 2026-10']);
    // April took the half-year before, and the own May the rest of it.
    const spring = person({ finishedTax: [...finished(['2027-01', '2027-02', '2027-03']), ...finished(['2027-05'], 40_000, { taxBefore: D(250), ofOwner: true })] });
    expect(taken(spring, company(), '2027-04')).toEqual(['1000 for 2026-10']);
    // Without an amount it waits.
    expect(taken(later, company('2027-01', null), '2027-01')).toEqual(['PLACE 2026-10']);
    const unknown = person({ joiningDate: parseDay('2026-11-18'), totals: null, finishedTax: owners(250, '2027-02') });
    expect([taken(unknown, company(), '2027-01'), told(unknown, company(), '2027-01')]).toEqual([['NO_INCOME 2026-10'], ['Ask the Owner.']]);
  });

  it('a month before it that a later run of HR pays goes by the choice of the Owner, as every month after it', () => {
    const late = (more: Partial<TaxPerson> = {}) => person({ finishedTax: owners(690, '2027-02'), isLate: true, ...more });
    const january = (who: TaxPerson) => [taken(who, company(), '2027-01'), told(who, company(), '2027-01')];
    expect(january(late())).toEqual([[], ['REST 560']]);
    const chosen = ofOwner(1_250, { notBefore: monthStart('2027-04') });
    expect(january(late({ choices: [chosen] }))).toEqual([[], []]);
    expect(taken(late({ choices: [chosen], isLate: false }), company(), '2027-04')).toEqual(['560 for 2026-10']);
    expect(taken(late({ choices: [ofOwner(1_250)] }), company(), '2027-01')).toEqual(['560 for 2026-10']);
    // Without an amount nobody is asked, and the person is paid.
    expect(january(late({ joiningDate: parseDay('2026-11-18'), totals: null }))).toEqual([[], []]);
  });

  it('is a point for the Owner alone when it was moved past the last pay', () => {
    const leaves = person({ exitDate: parseDay('2027-02-20'), finishedTax: owners(690), choices: [ofOwner(1_250, { notBefore: monthStart('2027-03') })] });
    expect([taken(leaves, company(), '2027-02'), told(leaves, company(), '2027-02')]).toEqual([[], ['MOVED 560']]);
    // Moved without an amount: by the rule, or left to the Owner where the rule needs the pay of a month that the Owner has.
    const moved = person({ exitDate: parseDay('2027-02-20'), choices: [choice(null, { byOwner: true, notBefore: monthStart('2027-03') })] });
    expect([taken(moved, company(), '2027-02'), told(moved, company(), '2027-02')]).toEqual([[], ['MOVED 1250']]);
    const inAugust = person({
      exitDate: parseDay('2027-08-20'), choices: [choice(null, { halfYear: APRIL, byOwner: true, notBefore: monthStart('2027-09') })],
      finishedTax: [...owners(1_250, '2027-01', 90_000), ...finished(['2027-02', '2027-03', '2027-04', '2027-05', '2027-06', '2027-07'], 18_000)],
    });
    expect([taken(inAugust, company(), '2027-08'), told(inAugust, company(), '2027-08')]).toEqual([[], ['CHOICE']]);
  });
});

describe('what a month takes', () => {
  it('is the tax of its half-year, from the month of the cut on, once', () => {
    expect(['2026-12', '2027-01', '2027-02'].map((month) => taken(person({ totals: totals('2026-12') }), company('2026-12'), month))).toEqual([[], ['1250 for 2026-10'], ['1250 for 2026-10']]);
    const paid = person({ finishedTax: finished(['2027-01'], 18_000, { tax: D(1_250) }) });
    expect(taken(paid, company(), '2027-02')).toEqual([]);
    // Its own payslip is finished: it still takes the same.
    expect(taken(paid, company(), '2027-01')).toEqual(['1250 for 2026-10']);
  });

  it('nothing is taken of a half-year that was to be taken before the first month', () => {
    expect(taken(person(), company(), '2027-01')).toEqual(['1250 for 2026-10']);
    expect(taken(person({ totals: totals('2027-04') }), company('2027-04'), '2027-04')).toEqual([]);
  });

  it('asks what was taken when the month of the cut lies before the first month', () => {
    const february = (second: number | null) => person({ totals: totals('2027-02', { last: 114_000, second }) });
    expect([690, 0, null].map((second) => taken(february(second), company('2027-02'), '2027-02'))).toEqual([[], ['690 for 2026-10'], ['NOT_SAID 2026-10']]);
    expect(halfYearTax(february(null), company('2027-02'), OCTOBER)?.why).toBe('Nobody has said what was taken for October 2026 to March 2027 before February 2027.');
    // Whoever has no tax to pay is not asked about.
    expect(taken(person({ totals: totals('2027-02', { last: 40_000 }) }), company('2027-02'), '2027-02')).toEqual([]);
  });

  it('of somebody who joined later is what HR chose, less what the totals say; whoever joined after the first month has none', () => {
    const joined = (day: string, more: Partial<TaxPerson>) => taken(person({ joiningDate: parseDay(day), choices: [choice(690)], ...more }), company('2027-02'), '2027-02');
    expect(joined('2026-11-18', { totals: totals('2027-02', { second: 690 }) })).toEqual([]);
    expect(joined('2027-02-10', { totals: null })).toEqual(['690 for 2026-10']);
    expect(taken(person({ joiningDate: parseDay('2026-11-18') }), company(), '2027-01')).toEqual(['JOINED_LATER 2026-10']);
  });

  it('is taken with the last pay, also before the month of the cut', () => {
    const leaves = person({ exitDate: parseDay('2026-12-11'), totals: totals('2026-12') });
    expect(taken(leaves, company('2026-12'), '2026-12')).toEqual(['1250 for 2026-10']);
  });

  it('each month of a leaver run is a last pay, and the oldest one takes the tax', () => {
    const leaves = person({ exitDate: parseDay('2026-12-11'), totals: totals('2026-11') });
    expect(taken(leaves, company('2026-11'), '2026-11', '2026-12')).toEqual(['1250 for 2026-10']);
    expect(taken(leaves, company('2026-11'), '2026-11')).toEqual([]);
    expect(taken({ ...leaves, finishedTax: finished(['2026-11'], 18_000, { tax: D(1_250) }) }, company('2026-11'), '2026-12')).toEqual([]);
  });

  it('a tax that was moved to a later month of the leaver run is taken there, and one past the run is told once', () => {
    const movedTo = (month: string) => person({ exitDate: parseDay('2027-03-11'), finishedTax: finished(['2027-01']), choices: [choice(null, { notBefore: monthStart(month) })] });
    const inRun = (month: string) => ['2027-02', '2027-03'].map((one) => taken(movedTo(month), company(), one, '2027-03'));
    expect(inRun('2027-03')).toEqual([[], ['1250 for 2026-10']]);
    expect(inRun('2027-04')).toEqual([[], ['1250 moved to 2027-04']]);
  });

  it('waits for the next pay, also into the next half-year, and no further back than one', () => {
    const none = (...months: string[]) => person({ finishedTax: finished(months) });
    expect(taken(none('2027-01'), company(), '2027-02')).toEqual(['1250 for 2026-10']);
    expect(taken(none('2027-01', '2027-02', '2027-03'), company(), '2027-04')).toEqual(['1250 for 2026-10']);
    const all = ['2027-01', '2027-02', '2027-03', '2027-04', '2027-05', '2027-06', '2027-07'];
    expect(taken(none(...all), company(), '2027-08')).toEqual(['1250 for 2026-10', '1250 for 2027-04']);
    expect(taken({ ...none(...all), finishedTax: [...finished(all.slice(0, 3)), ...finished(['2027-04'], 0, { taxBefore: D(1_250) }), ...finished(all.slice(4))] }, company(), '2027-08')).toEqual(['1250 for 2027-04']);
  });

  it('is what is missing when the amount is another one since', () => {
    const paid = person({ totals: totals('2027-01', { last: 114_000 }), finishedTax: finished(['2027-01'], 9_500, { tax: D(830) }), choices: [choice(930, { proposed: 930 })] });
    expect(taken(paid, company('2027-01', CHENNAI), '2027-02')).toEqual(['100 for 2026-10']);
    expect(taken({ ...paid, choices: [choice(830, { proposed: 830 })] }, company('2027-01', CHENNAI), '2027-02')).toEqual(['CONFIRM 2026-10']);
  });

  it('waits for the month to which HR has moved it, also past the last pay', () => {
    const moved = person({ choices: [choice(null, { notBefore: monthStart('2027-02') })] });
    expect(['2027-01', '2027-02'].map((month) => taken(moved, company(), month))).toEqual([[], ['1250 for 2026-10']]);
    expect(taken({ ...moved, exitDate: parseDay('2027-01-31') }, company(), '2027-01')).toEqual(['1250 moved to 2027-02']);
  });

  it('moved into the next half-year it is taken there, once', () => {
    const toApril = { notBefore: APRIL };
    const town = person({ totals: totals('2027-02', { second: 0 }), choices: [choice(null, toApril)] });
    const months = ['2027-02', '2027-03', '2027-04'];
    expect(months.map((month) => taken({ ...town, finishedTax: finished(months.filter((one) => one < month)) }, company('2027-02'), month))).toEqual([[], [], ['1250 for 2026-10']]);
    const after = [...finished(['2027-02', '2027-03'], 18_000), ...finished(['2027-04'], 18_000, { taxBefore: D(1_250) })];
    expect(taken({ ...town, finishedTax: after }, company('2027-02'), '2027-05')).toEqual([]);

    const chennai = person({ totals: totals('2027-01', { last: 114_000 }), choices: [choice(930, { proposed: 930, ...toApril })], finishedTax: finished(['2027-01'], 9_500, { tax: D(830) }) });
    expect(['2027-02', '2027-04'].map((month) => taken(chennai, company('2027-01', CHENNAI), month))).toEqual([[], ['100 for 2026-10']]);
    expect(taken({ ...chennai, finishedTax: [...chennai.finishedTax, ...finished(['2027-04'], 9_500, { taxBefore: D(100) })] }, company('2027-01', CHENNAI), '2027-05')).toEqual([]);
  });

  it('after a start in February it can still be taken in April, with or without a move, and once', () => {
    const of = company('2027-02');
    const said = (second: number | null, more: Partial<TaxPerson> = {}) => person({ totals: totals('2027-02', { second }), finishedTax: finished(['2027-02', '2027-03']), ...more });
    expect(taken(said(0), of, '2027-04')).toEqual(['1250 for 2026-10']);
    expect(taken(said(0, { finishedTax: [...finished(['2027-02', '2027-03']), ...finished(['2027-04'], 18_000, { taxBefore: D(1_250) })] }), of, '2027-05')).toEqual([]);
    // The last pay takes what is open for the half-year that has begun as well.
    expect(taken(said(0, { exitDate: parseDay('2027-06-20') }), of, '2027-06')).toEqual(['1250 for 2026-10', '1250 for 2027-04']);
    // It was taken in January, or nobody has said so.
    expect(taken(said(1_250), of, '2027-04')).toEqual([]);
    expect(taken(said(null), of, '2027-04')).toEqual(['NOT_SAID 2026-10']);
    // Confirmed anew in Chennai, after no pay in March.
    const chennai = person({ totals: totals('2027-02', { last: 114_000, second: 0 }), finishedTax: finished(['2027-02', '2027-03']), choices: [choice(930, { proposed: 930 })] });
    expect(taken(chennai, company('2027-02', CHENNAI), '2027-04')).toEqual(['930 for 2026-10']);
  });

  it('a start in April never looks at the half-year before, also with a choice for it', () => {
    for (const choices of [[], [choice(null, { notBefore: APRIL })]]) expect(taken(person({ totals: totals('2027-04', { second: 0 }), choices }), company('2027-04'), '2027-04')).toEqual([]);
  });

  it('what is above the most for the tax year is said once, also of a tax that was moved', () => {
    const moved = person({ totals: totals('2027-01', { first: 1_310 }), choices: [choice(null, { notBefore: APRIL })], finishedTax: finished(['2027-01', '2027-02', '2027-03'], 18_000) });
    expect(taken(moved, company(), '2027-04')).toEqual(['1190 for 2026-10', '60 above 2500']);
    const later = [...finished(['2027-04'], 18_000, { taxBefore: D(1_190) }), ...finished(['2027-05', '2027-06', '2027-07'], 18_000)];
    expect(taken({ ...moved, finishedTax: [...moved.finishedTax, ...later] }, company(), '2027-08')).toEqual(['1250 for 2027-04']);
  });

  it('the last pay asks what is still open, also when it was moved', () => {
    const notBefore = monthStart('2027-03');
    const unsaid = person({ totals: totals('2027-02'), exitDate: parseDay('2027-02-20'), choices: [choice(null, { notBefore })] });
    expect(taken(unsaid, company('2027-02'), '2027-02')).toEqual(['NOT_SAID 2026-10']);
    const again = person({ totals: totals('2027-01', { last: 114_000 }), exitDate: parseDay('2027-01-31'), choices: [choice(830, { proposed: 830, notBefore })] });
    expect(taken(again, company('2027-01', CHENNAI), '2027-01')).toEqual(['CONFIRM 2026-10']);
  });

  it('is never more than the law allows for a tax year', () => {
    const before = person({ totals: totals('2027-01', { first: 1_310 }) });
    expect(taken(before, company(), '2027-01')).toEqual(['1190 for 2026-10', '60 above 2500']);
    // The limit of the year in which the half-year lies, as it was on its 1 April.
    const higher = (from: Date) => ({ ...company(), law: [...PAY_LAW, { state: '', key: 'PT_LIMIT', validFrom: from, value: { yearly: 3_000 } }] });
    expect(taken(before, higher(OCTOBER), '2027-01')).toEqual(['1190 for 2026-10', '60 above 2500']);
    expect(taken({ ...before, finishedTax: finished(['2027-01', '2027-02', '2027-03']) }, higher(APRIL), '2027-04')).toEqual(['1190 for 2026-10', '60 above 2500']);
    // Said once.
    expect(taken({ ...before, finishedTax: finished(['2027-01'], 18_000, { tax: D(1_190) }) }, company(), '2027-02')).toEqual([]);
    // Both half-years of one tax year in one month.
    const lower = { ...company('2027-04'), law: [...PAY_LAW, { state: '', key: 'PT_LIMIT', validFrom: APRIL, value: { yearly: 2_000 } }] };
    expect(taken(person({ totals: totals('2027-04') }), lower, '2028-01')).toEqual(['1250 for 2027-04', '750 for 2027-10', '500 above 2000']);
  });

  it('is nothing for somebody who is free', () => expect(taken(person({ isFree: true }), company(), '2027-01')).toEqual([]));
});

it('the first half-year that a month of a span has to wait for', () => {
  const open = (who: TaxPerson, from: string, to: string) => { const tax = openTax(who, company('2026-12', CHENNAI), monthStart(from), monthStart(to)); return tax && `${tax.open} ${formatDay(tax.halfYear)}`; };
  const asha = person({ totals: totals('2026-12') });
  expect([open(asha, '2026-12', '2026-12'), open(asha, '2026-12', '2027-02')]).toEqual([null, 'CONFIRM 2026-10-01']);
  expect(open({ ...asha, exitDate: parseDay('2026-12-20') }, '2026-12', '2027-02')).toBe('CONFIRM 2026-10-01');
  expect(open({ ...asha, notPaidFrom: monthStart('2027-01') }, '2026-12', '2027-02')).toBeNull();
  // A finished payslip asks nothing any more.
  expect(open({ ...asha, finishedTax: finished(['2027-01']) }, '2027-01', '2027-01')).toBeNull();
});

describe('the month in which a half-year is really taken', () => {
  const months = (who: TaxPerson, of: TaxCompany, today: string) => [dueWith(who, of, OCTOBER, parseDay(today)), takenNext(who, of, OCTOBER, parseDay(today))].map((month) => month && monthText(month));

  it('is that of the cut, or the next pay after it', () => {
    expect(months(person({ totals: totals('2026-12') }), company('2026-12'), '2026-12-28')).toEqual(['2027-01', '2027-01']);
    expect(months(person({ totals: totals('2027-02', { second: 0 }) }), company('2027-02'), '2027-02-05')).toEqual(['2027-02', '2027-02']);
    expect(months(person({ finishedTax: finished(['2027-01']) }), company(), '2027-02-05')).toEqual(['2027-02', '2027-02']);
    expect(months(person({ joiningDate: parseDay('2027-02-10'), choices: [choice(690)] }), company(), '2027-02-12')).toEqual(['2027-02', '2027-02']);
    expect(months(person({ totals: totals('2026-12'), exitDate: parseDay('2026-12-11') }), company('2026-12'), '2026-12-05')).toEqual(['2026-12', '2026-12']);
  });

  it('is the later one to which HR has moved it, and none when nothing more is taken', () => {
    const moved = (more: Partial<TaxPerson> = {}) => person({ choices: [choice(null, { notBefore: monthStart('2027-03') })], ...more });
    expect(months(moved(), company(), '2027-01-20')).toEqual(['2027-01', '2027-03']);
    expect(months(moved({ exitDate: parseDay('2027-01-31') }), company(), '2027-01-20')).toEqual(['2027-01', null]);
    // The rest is above the most for the tax year.
    expect(months(person({ totals: totals('2027-01', { first: 1_310 }), finishedTax: finished(['2027-01'], 18_000, { tax: D(1_190) }) }), company(), '2027-02-05')[1]).toBeNull();
    expect(months(person({ notPaidFrom: monthStart('2026-12') }), company(), '2027-01-20')).toEqual([null, null]);
  });

  it('nobody has to decide a half-year at which no pay looks', () => {
    expect([{}, { notPaidFrom: monthStart('2026-12') }, { notPaidFrom: monthStart('2027-02') }].map((more) => isEverLookedAt(person(more), company('2026-11'), OCTOBER))).toEqual([true, false, true]);
  });

  it('later ones are those that can still take it, to the end of the next half-year', () => {
    const later = (who: TaxPerson, today: string) => laterMonths(who, company(), OCTOBER, parseDay(today)).map(monthText);
    const none = finished(['2027-01', '2027-02']);
    expect([later(person(), '2027-01-20')[0], later(person(), '2027-01-20').at(-1)]).toEqual(['2027-02', '2027-09']);
    expect(later(person({ finishedTax: none, exitDate: parseDay('2027-05-31') }), '2027-03-20')).toEqual(['2027-04', '2027-05']);
    expect(later(person({ exitDate: parseDay('2027-01-31') }), '2027-01-20')).toEqual([]);
  });
});

describe('a later month in the next half-year that has come', () => {
  const of = company('2027-01', CHENNAI);
  /** 830 was taken in January, 100 is moved to April. */
  const moved = (notBefore = APRIL) => person({
    totals: totals('2027-01', { last: 114_000 }), finishedTax: [...finished(['2027-01'], 9_500, { tax: D(830) }), ...finished(['2027-02', '2027-03'], 9_500)], choices: [choice(930, { proposed: 930, notBefore })],
  });
  const today = parseDay('2027-04-05');

  it('stays while something was taken already, because only the move makes April look at the rest', () => {
    expect(moveThatStays(moved(), of, OCTOBER, today)).toEqual(APRIL);
    expect(moveThatStays({ ...moved(), finishedTax: finished(['2027-01'], 9_500) }, of, OCTOBER, parseDay('2027-02-05'))).toBeNull();
    expect(moveThatStays(moved(monthStart('2027-03')), of, OCTOBER, today)).toBeNull();
    const sent = { amount: 930, notBefore: APRIL, reason: 'Little pay' };
    expect(checkedTaxChoice(moved(), of, OCTOBER, sent, today)).toEqual({ amount: 930, proposed: 930, notBefore: APRIL });
  });

  it('comes with the next pay when it is taken back earlier', () => {
    const toSeptember = { ...moved(monthStart('2027-09')), exitDate: parseDay('2027-06-20') };
    const inJune = { ...toSeptember, finishedTax: [...toSeptember.finishedTax, ...finished(['2027-04', '2027-05'], 9_500)] };
    const stays = moveThatStays(inJune, of, OCTOBER, parseDay('2027-06-05'));
    expect(stays).toEqual(monthStart('2027-06'));
    // Free for the half-year that has begun, which the last pay would take too.
    expect(taken({ ...inJune, choices: [choice(930, { proposed: 930, notBefore: stays }), choice(0, { halfYear: APRIL, proposed: null })] }, of, '2027-06')).toEqual(['100 for 2026-10']);
  });

  it('an earlier month can be chosen again', () => {
    const may = (who: TaxPerson, on: TaxCompany) => laterMonths(who, on, OCTOBER, parseDay('2027-05-05')).map(monthText);
    const none = finished(['2027-02', '2027-03', '2027-04']);
    expect(may(person({ totals: totals('2027-02', { second: 0 }), finishedTax: none, choices: [choice(null, { notBefore: monthStart('2027-09') })] }), company('2027-02'))[0]).toBe('2027-06');
    const toSeptember = moved(monthStart('2027-09'));
    expect(may({ ...toSeptember, finishedTax: [...toSeptember.finishedTax, ...finished(['2027-04'], 9_500)] }, of)).toEqual(['2027-06', '2027-07', '2027-08', '2027-09']);
  });

  it('can still be another later one', () => {
    expect(laterMonths(moved(), of, OCTOBER, today).map(monthText)).toEqual(['2027-05', '2027-06', '2027-07', '2027-08', '2027-09']);
  });
});

describe('what would tell the income', () => {
  const missing = (more: Partial<TaxPerson>, of = company(), halfYear = OCTOBER) => halfYearTax(person(more), of, halfYear)?.missing;
  it('is the opening totals, a payslip, or nothing', () => {
    expect(missing({ totals: null })).toBe('TOTALS');
    expect(missing({ totals: null, joiningDate: parseDay('2026-06-01') })).toBeNull();
    expect(missing({ finishedTax: finished(['2027-01', '2027-02'], 18_000) }, company(), APRIL)).toEqual(monthStart('2027-03'));
    expect(missing({})).toBeNull();
  });
});

describe('what HR sends for a half-year', () => {
  const sent = (more: Partial<SentTax>): SentTax => ({ amount: null, notBefore: null, reason: 'As told', ...more });
  const check = (who: TaxPerson, place: TaxPlace | null, more: Partial<SentTax>, halfYear = OCTOBER) => checkedTaxChoice(who, company('2027-01', place), halfYear, sent(more), parseDay('2027-01-20'));
  const refusal = (field: string, message: string) => expect.objectContaining({ status: 400, response: { message, details: { field } } });
  const conflict = (code: string, message: string) => expect.objectContaining({ status: 409, response: expect.objectContaining({ code, message }) });
  const low = person({ totals: totals('2027-01', { last: 114_000 }) });
  const unknown = person({ totals: null });

  it('is stored with what was proposed; only a yes to that needs no reason', () => {
    expect(check(low, CHENNAI, { amount: 930, reason: null })).toEqual({ amount: 930, proposed: 930, notBefore: null });
    expect(check(low, CHENNAI, { amount: 425 })).toEqual({ amount: 425, proposed: 930, notBefore: null });
    expect(check(unknown, MADURAI, { amount: 0 })).toEqual({ amount: 0, proposed: null, notBefore: null });
    expect(check(low, MADURAI, { notBefore: monthStart('2027-07') })).toEqual({ amount: null, proposed: null, notBefore: monthStart('2027-07') });
    for (const more of [{ amount: 425 }, { amount: 930, notBefore: monthStart('2027-02') }]) expect(() => check(low, CHENNAI, { ...more, reason: null })).toThrow(refusal('reason', 'Write why.'));
  });

  it('takes a choice away with nothing', () => {
    expect(check({ ...low, choices: [choice(425, { proposed: 930 })] }, CHENNAI, { reason: null })).toBeNull();
    expect(check(low, MADURAI, { reason: null })).toBeNull();
    for (const more of [{}, { notBefore: monthStart('2027-02') }]) expect(() => check(low, CHENNAI, more)).toThrow(refusal('amount', 'Choose an amount.'));
  });

  it('is one of the amounts of the place, and in a town only where the pay of the year before is not known', () => {
    expect(() => check(low, CHENNAI, { amount: 900 })).toThrow(refusal('amount', 'Choose one of the amounts of Chennai.'));
    expect(() => check(person(), MADURAI, { amount: 690 })).toThrow(refusal('amount', "Last year's pay gives the amount: ₹1,250. It can only be taken later."));
    expect(check(person({ choices: [choice(690)] }), MADURAI, { amount: 1_025 })).toMatchObject({ amount: 1_025 });
  });

  it('can be moved to a month that can still take it', () => {
    for (const month of ['2027-01', '2027-10']) expect(() => check(low, MADURAI, { notBefore: monthStart(month) })).toThrow(refusal('notBefore', 'Choose a month from February to September 2027.'));
  });

  it('is only for a half-year in which the person works here, and never for somebody who is free', () => {
    expect(() => check(person({ joiningDate: APRIL }), MADURAI, { amount: 0 })).toThrow(refusal('halfYear', 'Choose a half-year from the list.'));
    expect(() => check(person({ isFree: true }), MADURAI, { amount: 0 })).toThrow(conflict('TAX_FREE', 'Asha Rao is free from professional tax.'));
    expect(() => check(low, null, { amount: 0 })).toThrow(conflict('PLACE_NOT_CONFIRMED', 'T. Nagar has no town or village yet.'));
  });
});
