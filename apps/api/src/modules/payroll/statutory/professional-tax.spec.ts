import { Prisma } from '@prisma/client';
import { PAY_LAW } from '../../hr-settings/law-rows.testing';
import { CHENNAI, MADURAI, shopIn, shopsIn, taxPlace, VILLAGE } from '../month/month.testing';
import { monthOf } from '../month-pay';
import { formatDay, parseDay } from '../pay-lines';
import { monthStart, monthText } from '../pay-months';
import { bandAmount, checkedTaxChoice, dueWith, type FinishedTax, halfYearTax, isEverLookedAt, lastYearIncome, laterMonths, moveThatStays, openTax, type SentTax, takenNext, type TaxChoice, type TaxCompany, taxOfMonth, type TaxPerson, type TaxPlace, type TaxShop } from './professional-tax';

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

  it("a month that a run of the Owner's holds is as one that is not finished, and what it took is taken without a word", () => {
    const owners = (tax: number) => finished(['2027-01'], 0, { ptIncome: null, taxablePay: null, tax: D(tax) });
    const shown = person({ finishedTax: owners(1_250) });
    expect(taken(shown, company(), '2027-02')).toEqual([]);
    expect(halfYearTax(shown, company(), OCTOBER)).toMatchObject({ amount: 1_250, open: null, taken: D(1_250), takenTold: null });
    expect(taken(person({ finishedTax: owners(690) }), company(), '2027-02')).toEqual(['560 for 2026-10']);
    // It took nothing, so there is nothing to keep silent about.
    expect(halfYearTax(person({ finishedTax: owners(0) }), company(), OCTOBER)).toMatchObject({ taken: D(0), takenTold: D(0) });
    const since = person({ finishedTax: [...owners(1_250), ...finished(['2027-02', '2027-03'], 18_000)] });
    expect(halfYearTax(since, company(), APRIL)).toMatchObject({ income: null, open: 'NO_INCOME', why: 'The pay of January 2027 is not finished yet.', takenTold: D(0) });
    // No payslip of January takes anything any more.
    expect(takenNext(person({ finishedTax: owners(690) }), company(), OCTOBER, parseDay('2027-01-28'))).toEqual(monthStart('2027-02'));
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
