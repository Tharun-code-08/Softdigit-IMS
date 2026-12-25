import type { HrEsiCoverKind, HrPfCoverKind } from '@prisma/client';
import { PAY_LAW } from '../../hr-settings/law-rows.testing';
import type { PricedEntry } from '../pay-amounts';
import { entry, PARTS } from '../pay-entries.testing';
import { formatDay, parseDay } from '../pay-lines';
import { monthStart, monthText } from '../pay-months';
import {
  checkedEsi, checkedPf, coverSpan, esiIn, esiProposal, openCovers, pfIn, pfProposal, raiseEnteredOn,
  type CoverCompany, type CoverPerson, type EsiLine, type PfLine, type Proposal, type SentEsi, type SentPf,
} from './covers';

const company: CoverCompany = { parts: PARTS, law: PAY_LAW, pfSince: parseDay('2020-04-01'), esiSince: parseDay('2020-04-01') };
const HOURLY = { payType: 'HOURLY' } as const;
const CEILING = { employeeOn: 'CEILING', employerOn: 'CEILING' } as const;
const FULL_PAY = { employeeOn: 'FULL_PAY', employerOn: 'FULL_PAY' } as const;

/** Basic pay from a day on, typed on that day unless another one is given. */
const basic = (amount: number, from = '2025-01-01', on = from) => entry('basic', amount, from, { on });
/** Somebody who has worked here for years with this pay, and for whom nothing is decided yet. */
const person = (entries: PricedEntry[], more: Partial<CoverPerson> = {}): CoverPerson => ({
  status: 'ACTIVE', isActive: true, joiningDate: parseDay('2024-03-04'), exitDate: null, dateOfBirth: parseDay('1990-05-10'), disabilityFrom: null, notPaidFrom: null, entries, pf: [], esi: [], ...more,
});
/** Decided for a month, and proposed the same way unless something else is said. */
const pf = (month: string, cover: HrPfCoverKind, more: Partial<PfLine> = {}): PfLine => ({ month: monthStart(month), cover, ...CEILING, proposed: cover, ...more });
const esi = (month: string, cover: HrEsiCoverKind, more: Partial<EsiLine> = {}): EsiLine => ({ month: monthStart(month), cover, until: null, proposed: cover, ...more });

/** "OUT", "UNTIL_PERIOD_END 2027-03-31", or "ASK" where the server cannot say it. */
const inShort = ({ cover, until }: Pick<Proposal<string>, 'cover' | 'until'>) => [cover ?? 'ASK', ...(until ? [formatDay(until)] : [])].join(' ');
const refusal = (field: string, message: string) => expect.objectContaining({ status: 400, response: { message, details: { field } } });

/** The months from `from` on that are open first, and what is proposed for them: "2027-04 OUT". */
function openFor(who: CoverPerson, from: string, to = '2027-12') {
  const open = openCovers(who, company, monthStart(from), monthStart(to));
  return { pf: open.pf && `${monthText(open.pf.month)} ${inShort(open.pf)}`, esi: open.esi && `${monthText(open.esi.month)} ${inShort(open.esi)}` };
}
/** Says yes to one open month after the other, until nothing is open or the server can only ask. Answers all of them. */
function sayYes(what: 'pf' | 'esi', who: CoverPerson, from: string): string[] {
  const open = openCovers(who, company, monthStart(from), monthStart('2027-12'))[what];
  if (!open) return [];
  const { month, cover } = open;
  const asked = `${monthText(month)} ${inShort(open)}`;
  if (!cover) return [asked];
  const yes = { cover, reason: null };
  const line = { month, ...(what === 'pf' ? checkedPf(who, company, month, yes as SentPf) : checkedEsi(who, company, month, yes as SentEsi)) };
  const others = [...who[what]].filter((one) => one.month.getTime() !== month.getTime());
  return [asked, ...sayYes(what, { ...who, [what]: [...others, line] }, from)];
}

describe('what the server proposes for PF', () => {
  const of = (month: string, who: CoverPerson) => pfProposal(who, company, monthStart(month));
  const were = 'Whoever was in PF before, here or elsewhere, stays in. Say whether this person was.';

  it.each<[string, PricedEntry[], string, string]>([
    ['₹18,000', [basic(18_000)], 'PF_AND_PENSION', '₹18,000 a month counts, at most ₹25,000.'],
    ['₹25,000', [basic(25_000)], 'PF_AND_PENSION', '₹25,000 a month counts, at most ₹25,000.'],
    ['₹120 an hour', [entry('basic', 120, '2025-01-01', HOURLY)], 'PF_AND_PENSION', '₹24,960 a month counts, at most ₹25,000.'],
    ['₹25,000 and as much in allowances', [basic(25_000), entry('rent', 25_000, '2025-01-01')], 'PF_AND_PENSION', '₹25,000 a month counts, at most ₹25,000.'],
    ['₹10,001 and ₹12,000 in allowances', [basic(10_001), entry('rent', 12_000, '2025-01-01')], 'PF_AND_PENSION', '₹11,000.50 a month counts, at most ₹25,000.'],
    ['₹25,000.01', [entry('basic', '25000.01', '2025-01-01')], 'ASK', `₹25,000.01 a month counts, more than ₹25,000. ${were}`],
    ['₹121 an hour', [entry('basic', 121, '2025-01-01', HOURLY)], 'ASK', `₹25,168 a month counts, more than ₹25,000. ${were}`],
    ['₹20,000 and ₹40,000 in allowances', [basic(20_000), entry('rent', 40_000, '2025-01-01')], 'ASK', `₹30,000 a month counts, more than ₹25,000. ${were}`],
  ])('for somebody new with %s', (_, entries, cover, why) => {
    const proposal = of('2027-01', person(entries))!;
    expect([inShort(proposal), proposal.why]).toEqual([cover, why]);
  });

  it('says when its question is whether somebody was in before, and only then', () => {
    const asks = (who: CoverPerson, month = '2027-01') => { const { pf: of, esi: and } = openCovers(who, company, monthStart(month), monthStart(month)); return [of, and].map((open) => open && [open.cover, !!open.asksBefore]); };
    expect(asks(person([basic(30_000)]))).toEqual([[null, true], [null, true]]);
    expect(asks(person([basic(18_000)]))).toEqual([['PF_AND_PENSION', false], ['IN', false]]);
    expect(asks(person([entry('special', 30_000, '2025-01-01')]))).toEqual([[null, false], [null, false]]);
    expect(asks(person([basic(18_000)], { dateOfBirth: parseDay('1969-01-31') }))[0]).toEqual([null, false]);
  });

  it('whoever was never in and earns more stays out, until the pay is at most the ceiling on one day of a month', () => {
    const never = { pf: [pf('2027-01', 'OUT', { proposed: null })] };
    expect(of('2027-02', person([basic(28_000), basic(30_000, '2027-02-01')], never))).toEqual({ cover: 'OUT', until: null, why: '₹30,000 a month counts, more than ₹25,000, and this person was never in PF.' });
    const lowered = (from: string) => person([basic(28_000), basic(24_000, from)], never);
    for (const from of ['2027-02-01', '2027-02-16', '2027-02-28']) expect(sayYes('pf', lowered(from), '2027-01')).toEqual(['2027-02 PF_AND_PENSION']);
    expect(of('2027-02', lowered('2027-02-16'))!.why).toBe('₹24,000 a month counts, at most ₹25,000.');
  });

  it('whoever is in stays in as before, with any pay', () => {
    const raised = person([basic(18_000), basic(40_000, '2027-03-01')], { pf: [pf('2027-01', 'PF_AND_PENSION')] });
    const lowered = person([basic(30_000), basic(24_000, '2027-03-01')], { pf: [pf('2027-01', 'PF_ONLY', { proposed: null })] });
    for (const [who, cover] of [[raised, 'PF_AND_PENSION'], [lowered, 'PF_ONLY']] as const) {
      expect(of('2027-03', who)).toEqual({ cover, until: null, why: 'Is in PF, and stays in.' });
      expect(openFor(who, '2027-01').pf).toBeNull();
    }
  });

  it('whoever came in this month stays in when a raise is entered later, but was never in when the pay is put right by its first day', () => {
    const raised = (lowFrom: string, on: string) => person(
      [basic(28_000), basic(24_000, lowFrom, '2027-01-10'), basic(26_000, '2027-02-01', on)], { pf: [pf('2027-01', 'OUT', { proposed: null }), pf('2027-02', 'PF_AND_PENSION')] },
    );
    for (const lowFrom of ['2027-02-01', '2027-02-08']) expect(openFor(raised(lowFrom, '2027-02-20'), '2027-01').pf).toBeNull();
    for (const on of ['2027-01-12', '2027-02-01']) expect(openFor(raised('2027-02-01', on), '2027-01').pf).toBe('2027-02 OUT');
    // Nor in February when the lower pay came only in March, whatever is entered after that.
    const inMarch = raised('2027-02-01', '2027-01-12');
    expect(openFor({ ...inMarch, entries: [...inMarch.entries, basic(24_000, '2027-03-01', '2027-01-13'), basic(26_000, '2027-04-01')] }, '2027-01').pf).toBe('2027-02 OUT');
  });

  it('pension ends at 58, and HR says whether it counts for the month of the birthday', () => {
    const born = (day: string, ...decided: PfLine[]) => person([basic(20_000)], { dateOfBirth: parseDay(day), pf: decided });
    expect(of('2027-01', born('1967-05-01'))).toEqual({ cover: 'PF_ONLY', until: null, why: '58 since 1 May 2025, so pension has ended.' });
    expect(of('2027-01', born('1969-01-31'))).toEqual({ cover: null, until: null, why: '58 on 31 January 2027. Pension ends then: say whether it still counts for this month.' });
    expect(['1968-12-31', '1969-01-01', '1969-02-01'].map((day) => inShort(of('2027-01', born(day))!))).toEqual(['PF_ONLY', 'ASK', 'PF_AND_PENSION']);

    const january = pf('2027-01', 'PF_AND_PENSION');
    expect(openFor(born('1969-03-14', january), '2027-01', '2027-02').pf).toBeNull();
    expect(openFor(born('1969-03-14', january), '2027-01').pf).toBe('2027-03 ASK');
    expect(sayYes('pf', born('1969-03-14', january, pf('2027-03', 'PF_AND_PENSION', { proposed: null })), '2027-01')).toEqual(['2027-04 PF_ONLY']);
    expect(openFor(born('1969-03-14', january, pf('2027-03', 'PF_ONLY', { proposed: null })), '2027-01').pf).toBeNull();
    // Without pension the birthday changes nothing.
    expect(openFor(born('1969-03-14', pf('2027-01', 'PF_ONLY', { proposed: 'PF_AND_PENSION' })), '2027-01').pf).toBeNull();
    // Whoever comes in in that month is asked about too, unless HR has said no to PF.
    const comesIn = (proposed: HrPfCoverKind | null) => person([basic(28_000), basic(24_000, '2027-03-01')], { dateOfBirth: parseDay('1969-03-14'), pf: [pf('2027-01', 'OUT', { proposed })] });
    expect(([null, 'OUT', 'PF_AND_PENSION'] as const).map((proposed) => openFor(comesIn(proposed), '2027-01').pf)).toEqual(['2027-03 ASK', '2027-03 ASK', '2027-04 PF_ONLY']);
  });

  it('says that the date of birth is missing, where pension counts', () => {
    const why = (...decided: PfLine[]) => of('2027-02', person([basic(18_000)], { dateOfBirth: null, pf: decided }))!.why;
    expect(why()).toBe('₹18,000 a month counts, at most ₹25,000. No date of birth is saved. Pension ends at 58.');
    expect(why(pf('2027-01', 'PF_AND_PENSION'))).toBe('Is in PF, and stays in. No date of birth is saved. Pension ends at 58.');
    expect(why(pf('2027-01', 'PF_ONLY'))).toBe('Is in PF, and stays in.');
  });
});

describe('what the server proposes for ESI', () => {
  const of = (month: string, who: CoverPerson) => {
    const { why, ...proposal } = esiProposal(who, company, monthStart(month))!;
    return [inShort(proposal), why];
  };
  const [UNTIL_MARCH, UNTIL_SEPTEMBER] = ['UNTIL_PERIOD_END 2027-03-31', 'UNTIL_PERIOD_END 2027-09-30'];
  const above = '₹23,000 a month counts, more than ₹21,000.';
  const wereInOctober = `${above} Whoever was in ESI on 1 October 2026 stays in until 31 March 2027. Say whether this person was.`;
  const joinedInJanuary = { joiningDate: parseDay('2027-01-18') };
  /** With it ₹6,000 more count. */
  const travelUntil = (lastDay: string) => entry('travel', 30_000, '2025-01-01', { ends: [lastDay, lastDay] });

  it.each<[string, CoverPerson, string, string]>([
    ['₹18,000', person([basic(18_000)]), 'IN', '₹18,000 a month counts, at most ₹21,000.'],
    ['₹21,000', person([basic(21_000)]), 'IN', '₹21,000 a month counts, at most ₹21,000.'],
    ['₹90 an hour', person([entry('basic', 90, '2025-01-01', HOURLY)]), 'IN', '₹18,720 a month counts, at most ₹21,000.'],
    ['₹20,000 and as much in allowances', person([basic(20_000), entry('rent', 20_000, '2025-01-01')]), 'IN', '₹20,000 a month counts, at most ₹21,000.'],
    ['₹23,000 and a disability', person([basic(23_000)], { disabilityFrom: parseDay('2026-06-01') }), 'IN', '₹23,000 a month counts, at most ₹25,000, the limit with a disability.'],
    ['₹23,000 from the joining day on', person([basic(23_000, '2027-01-18')], joinedInJanuary), 'OUT', above],
    [
      '₹26,000 from the joining day on, and a disability', person([basic(26_000, '2027-01-18')], { ...joinedInJanuary, disabilityFrom: parseDay('2027-01-18') }),
      'OUT', '₹26,000 a month counts, more than ₹25,000, the limit with a disability.',
    ],
    ['a raise above the limit in this half-year', person([basic(19_500), basic(23_000, '2026-12-01')]), UNTIL_MARCH, `${above} Whoever was in ESI in this half-year stays in until 31 March 2027.`],
    ['₹23,000 for years', person([basic(23_000)]), 'ASK', wereInOctober],
    // Nobody knows what they earned before.
    ['₹23,000, and no pay before this month', person([basic(23_000, '2027-01-01')]), 'ASK', wereInOctober],
  ])('in January 2027 for %s', (_, who, cover, why) => expect(of('2027-01', who)).toEqual([cover, why]));

  it('asks about the first day of the half-year on which the person works here and the company is registered', () => {
    const were = (day: string) => `${above} Whoever was in ESI on ${day} stays in until 31 March 2027. Say whether this person was.`;
    expect(of('2027-01', person([basic(23_000, '2026-11-05')], { joiningDate: parseDay('2026-11-05') }))).toEqual(['ASK', were('5 November 2026')]);
    expect(esiProposal(person([basic(23_000)]), { ...company, esiSince: parseDay('2026-11-01') }, monthStart('2027-01'))!.why).toBe(were('1 November 2026'));
  });

  it('knows no limit of before 21 November 2026', () => {
    const [low, high] = [person([basic(18_000)]), person([basic(23_000)])];
    expect(of('2026-10', low)).toEqual(['ASK', 'The ESI limit of before 21 November 2026 is not in our table. Say yourself whether this person is in ESI.']);
    expect(of('2026-11', low)).toEqual(['IN', '₹18,000 a month counts, at most ₹21,000.']);
    expect(of('2026-11', high)[0]).toBe('ASK');
    // The next half-year begins after that day.
    expect(of('2027-04', high)).toEqual(['OUT', above]);
  });

  it.each<[string, CoverPerson, string[]]>([
    ['a disability from 1 March on', person([basic(23_000)], { disabilityFrom: parseDay('2027-03-01'), esi: [esi('2027-01', 'OUT')] }), ['2027-03 IN']],
    ['a disability from 16 March on', person([basic(23_000)], { disabilityFrom: parseDay('2027-03-16'), esi: [esi('2027-01', 'OUT')] }), ['2027-03 IN']],
    ['a raise above the limit from 1 December on', person([basic(19_500), basic(23_000, '2026-12-01')]), [`2027-01 ${UNTIL_MARCH}`]],
    ['lower pay from 1 February on', person([basic(23_000), basic(20_000, '2027-02-01')], { esi: [esi('2027-01', 'OUT')] }), ['2027-02 IN']],
    ['an allowance that ends on 15 February', person([basic(18_000), travelUntil('2027-02-15')], { esi: [esi('2027-01', 'OUT')] }), ['2027-02 IN']],
    ['a raise above the limit from 16 January on', person([basic(18_000), basic(23_000, '2027-01-16')], { esi: [esi('2026-12', 'IN')] }), [`2027-01 ${UNTIL_MARCH}`]],
    // In on 1 April, so until the end of that half-year.
    ['pay within the limit only from 1 to 18 April', person([basic(23_000), basic(20_000, '2027-04-01'), basic(23_000, '2027-04-19')], { esi: [esi('2027-01', 'OUT')] }), [`2027-04 ${UNTIL_SEPTEMBER}`]],
  ])('follows %s', (_, who, open) => expect(sayYes('esi', who, '2027-01')).toEqual(open));

  describe('a raise above the limit takes nobody out before the end of the half-year in which it was entered', () => {
    const raised = (from: string, on: string, decided = [esi('2027-01', 'IN')]) => person([basic(18_000), basic(23_000, from, on)], { esi: decided });

    it.each<[string, string, string, string[]]>([
      ['2027-04-01', '2027-03-20', '2027-01', ['2027-04 OUT']],
      ['2027-04-01', '2027-04-01', '2027-01', ['2027-04 OUT']],
      ['2027-04-01', '2027-04-20', '2027-01', [`2027-04 ${UNTIL_SEPTEMBER}`]],
      ['2027-03-01', '2027-04-20', '2027-01', [`2027-03 ${UNTIL_SEPTEMBER}`]],
      ['2027-03-01', '2027-04-20', '2027-04', [`2027-04 ${UNTIL_SEPTEMBER}`]],
      ['2027-03-01', '2027-03-10', '2027-01', [`2027-03 ${UNTIL_MARCH}`]],
      ['2027-02-01', '2027-05-05', '2027-05', [`2027-05 ${UNTIL_SEPTEMBER}`]],
      // Entered on the day on which the law looks again, for days before it.
      ['2027-03-01', '2027-04-01', '2027-01', [`2027-03 ${UNTIL_SEPTEMBER}`]],
      ['2027-03-01', '2027-04-01', '2027-04', [`2027-04 ${UNTIL_SEPTEMBER}`]],
    ])('from %s, entered on %s, looked at from %s on', (from, on, first, open) => expect(sayYes('esi', raised(from, on), first)).toEqual(open));

    it('says so when that moves the end into a later half-year, and else shows the amounts', () => {
      expect(of('2027-03', raised('2027-03-01', '2027-04-20'))[1]).toBe('The raise was entered on 20 April 2027. Whoever was in ESI then stays in until 30 September 2027.');
      for (const [from, on] of [['2027-03-01', '2027-03-01'], ['2027-03-01', '2027-03-10'], ['2027-03-16', '2027-03-10']]) {
        expect(of('2027-03', raised(from, on))[1]).toBe(`${above} Whoever was in ESI in this half-year stays in until 31 March 2027.`);
      }
    });

    it('also when nothing was decided before: the pay of the month before says it', () => {
      const months = (who: CoverPerson) => ['2027-04', '2027-05'].map((month) => of(month, who)[0]);
      expect(months(raised('2027-04-01', '2027-04-20', []))).toEqual([UNTIL_SEPTEMBER, UNTIL_SEPTEMBER]);
      expect(months(raised('2027-04-01', '2027-03-20', []))).toEqual(['OUT', 'OUT']);
      // Paid until 15 March, and again from 1 April on; or only from 1 April on.
      const again = [basic(18_000, '2027-04-01'), basic(23_000, '2027-04-01', '2027-04-20')];
      expect(months(person([entry('basic', 18_000, '2025-01-01', { ends: ['2027-03-15', '2027-03-10'] }), ...again]))).toEqual([UNTIL_SEPTEMBER, UNTIL_SEPTEMBER]);
      expect(months(person(again))).toEqual(['ASK', 'ASK']);
      // As it was known then: nobody had entered yet that the raise counts from before the half-year on.
      expect(months(raised('2027-03-01', '2027-04-05', []))).toEqual([UNTIL_SEPTEMBER, UNTIL_SEPTEMBER]);
      expect(of('2027-10', raised('2027-09-01', '2027-10-05', []))[0]).toBe('UNTIL_PERIOD_END 2028-03-31');
      // With all pay entered only in April, nobody can tell a raise from a mistake that was put right, unless it counts from 1 April on.
      const enteredInApril = (from: string) => person([basic(18_000, '2025-01-01', '2027-04-05'), basic(23_000, from, '2027-04-06')]);
      expect(['2025-01-01', '2027-04-01'].map((from) => months(enteredInApril(from)))).toEqual([['ASK', 'ASK'], [UNTIL_SEPTEMBER, UNTIL_SEPTEMBER]]);
    });

    it('also for whoever came in only this month, once HR has said that they are in', () => {
      const joined = (decided: EsiLine[], on: string, ...more: PricedEntry[]) => openFor(
        person([basic(20_000, '2027-04-10', '2027-04-05'), basic(23_000, '2027-04-10', on), ...more], { joiningDate: parseDay('2027-04-10'), esi: decided }), '2027-01',
      ).esi;
      const isIn = [esi('2027-04', 'IN')];
      expect(joined(isIn, '2027-04-20')).toBe(`2027-04 ${UNTIL_SEPTEMBER}`);
      expect(joined(isIn, '2027-04-20', entry('travel', 500, '2027-04-25', { on: '2027-04-20' }))).toBe(`2027-04 ${UNTIL_SEPTEMBER}`);
      // Put right before the first day was over; nothing decided, so it can be a mistake; HR has said no.
      expect(['2027-04-08', '2027-04-10'].map((on) => joined(isIn, on))).toEqual(['2027-04 OUT', '2027-04 OUT']);
      expect([joined([], '2027-04-20'), joined([esi('2027-04', 'OUT', { proposed: 'IN' })], '2027-04-20')]).toEqual(['2027-04 OUT', null]);

      // Out before, in with less pay from 1 or 9 April on.
      for (const lowFrom of ['2027-04-01', '2027-04-09']) {
        const who = person([basic(23_000), basic(20_500, lowFrom), basic(23_000, '2027-04-01', '2027-04-20')], { esi: [esi('2027-01', 'OUT'), ...isIn] });
        expect(openFor(who, '2027-01').esi).toBe(`2027-04 ${UNTIL_SEPTEMBER}`);
      }
    });

    it('also when it had been entered before and was taken out again before its first day', () => {
      const first = entry('basic', 23_000, '2027-04-01', { on: '2027-03-20', takenOut: '2027-03-25' });
      const who = person([basic(18_000), first, basic(23_000, '2027-04-01', '2027-04-20')], { esi: [esi('2027-01', 'IN'), esi('2027-04', 'OUT')] });
      expect(openFor(who, '2027-01').esi).toBe(`2027-04 ${UNTIL_SEPTEMBER}`);
    });

    it('also for whoever was in only until the end of the half-year before', () => {
      const entered = (on: string) => person(
        [basic(19_500), basic(23_000, '2026-12-01'), basic(20_000, '2027-04-01', '2027-03-20'), basic(23_000, '2027-04-01', on)], { esi: [esi('2027-01', 'UNTIL_PERIOD_END', { until: parseDay('2027-03-31') })] },
      );
      expect(sayYes('esi', entered('2027-04-20'), '2027-01')).toEqual([`2027-04 ${UNTIL_SEPTEMBER}`]);
      expect(sayYes('esi', entered('2027-04-01'), '2027-01')).toEqual([]);
    });

    it('also when it was planned for a later day first', () => {
      const who = person([basic(18_000), basic(23_000, '2027-04-07', '2027-03-30'), basic(23_000, '2027-03-01', '2027-04-10')], { esi: [esi('2027-01', 'IN')] });
      expect(sayYes('esi', who, '2027-04')).toEqual([`2027-04 ${UNTIL_SEPTEMBER}`]);
    });

    it('also when the old pay was ended first, and the new one entered later', () => {
      const old = entry('basic', 18_000, '2025-01-01', { ends: ['2027-03-31', '2027-03-20'] });
      expect(sayYes('esi', person([old, basic(23_000, '2027-04-01', '2027-04-20')], { esi: [esi('2027-01', 'IN')] }), '2027-01')).toEqual([`2027-04 ${UNTIL_SEPTEMBER}`]);
    });

    it('but they are out from 1 April on when it was known by then, whatever is entered about it later', () => {
      // Dated back to March; and the same ₹23,000 typed again as two parts, on two days.
      const datedBack = [basic(18_000), basic(23_000, '2027-04-01', '2027-03-20'), basic(23_000, '2027-03-01', '2027-04-05')];
      for (const decided of [[], [esi('2027-01', 'IN')]]) expect(of('2027-04', person(datedBack, { esi: decided }))).toEqual(['OUT', above]);
      const inTwoParts = (from: string, on: string, ...decided: EsiLine[]) => openFor(
        person([basic(18_000), basic(23_000, from, on), basic(15_000, from, '2027-05-05'), entry('travel', 31_000, from, { on: '2027-05-06' })], { esi: [esi('2027-01', 'IN'), ...decided] }), '2027-01',
      ).esi;
      expect(inTwoParts('2027-04-01', '2027-03-20', esi('2027-04', 'OUT'))).toBeNull();
      expect(inTwoParts('2027-03-01', '2027-02-20', esi('2027-03', 'UNTIL_PERIOD_END', { until: parseDay('2027-03-31') }))).toBeNull();
    });

    it('but only the one that went above it', () => {
      expect(sayYes('esi', person([basic(19_500), basic(23_000, '2026-12-01'), basic(25_000, '2027-03-01', '2027-04-20')]), '2027-01')).toEqual([`2027-01 ${UNTIL_MARCH}`]);
      // The same pay, ended and entered again.
      const ended = entry('basic', 23_000, '2026-12-01', { ends: ['2027-03-31', '2027-03-20'] });
      expect(sayYes('esi', person([basic(19_500), ended, basic(23_000, '2027-04-01', '2027-04-20')]), '2027-01')).toEqual([`2027-01 ${UNTIL_MARCH}`]);
      // Also while a percentage of it went on in between.
      const stopped = entry('basic', 23_000, '2025-01-01', { ends: ['2027-03-10', '2027-03-05'] });
      expect(of('2027-04', person([stopped, entry('rent', 40, '2027-01-01', { unit: 'PERCENT' }), basic(23_000, '2027-04-01', '2027-04-20')]))).toEqual(['OUT', above]);
    });

    it('and is over on 1 October', () => {
      const who = raised('2027-04-01', '2027-04-20', [esi('2027-04', 'UNTIL_PERIOD_END', { until: parseDay('2027-09-30') })]);
      expect(of('2027-10', who)).toEqual(['OUT', above]);
      expect(openFor(who, '2027-04', '2028-03').esi).toBeNull();
    });
  });

  it('a raise was entered on the day on which the wages went from within the limit to above it', () => {
    const entered = (day: string, ...entries: PricedEntry[]) => { const on = raiseEnteredOn(person(entries), company, parseDay(day)); return on && formatDay(on); };
    expect(entered('2027-03-01', basic(18_000), basic(23_000, '2027-03-01', '2027-04-20'), basic(25_000, '2027-03-01', '2027-05-02'))).toBe('2027-04-20');
    expect(entered('2027-03-01', basic(23_000))).toBeNull();
    expect(entered('2027-03-01', basic(18_000), travelUntil('2027-02-28'), basic(23_000, '2027-03-01', '2027-04-20'))).toBe('2027-04-20');
    // The old pay was ended on 10 April, which is no raise.
    const ended = entry('basic', 18_000, '2025-01-01', { ends: ['2027-02-28', '2027-04-10'] });
    expect([entered('2027-03-01', ended), entered('2027-03-01', ended, basic(23_000, '2027-03-01', '2027-04-20'))]).toEqual([null, '2027-04-20']);
    // A lower amount by mistake, until somebody took it out.
    expect(entered('2027-03-01', basic(23_000), entry('basic', 18_000, '2027-02-01', { takenOut: '2027-04-20' }))).toBe('2027-04-20');
    // Known on the day itself, and typed again later.
    const typedAgain = (on: string) => entered('2027-03-01', basic(18_000), basic(23_000, '2027-03-01', on), basic(20_000, '2027-03-01', '2027-05-05'), basic(23_000, '2027-03-01', '2027-05-06'));
    expect(['2027-02-20', '2027-03-01', '2027-03-02'].map(typedAgain)).toEqual(['2027-02-20', '2027-03-01', '2027-05-06']);
    // Nobody knows the limit of that day.
    expect(entered('2026-11-20', basic(18_000), basic(23_000, '2026-11-20'))).toBeNull();
  });
});

describe('there is nothing to decide', () => {
  /** What is proposed for PF and for ESI, "-" where there is nothing to decide. */
  const both = (month: string, who: CoverPerson, of = company) => [pfProposal(who, of, monthStart(month)), esiProposal(who, of, monthStart(month))].map((proposal) => (proposal ? inShort(proposal) : '-')).join(' ');
  const who = (more: Partial<CoverPerson> = {}) => person([basic(18_000)], more);

  it('for a company that is not registered, nor for the days before it was', () => {
    expect(both('2027-01', who(), { ...company, pfSince: null })).toBe('- IN');
    expect(both('2027-01', who(), { ...company, esiSince: null })).toBe('PF_AND_PENSION -');
    const since = { ...company, pfSince: parseDay('2027-01-15'), esiSince: parseDay('2027-01-15') };
    expect([both('2026-12', who(), since), both('2027-01', who(), since)]).toEqual(['- -', 'PF_AND_PENSION IN']);
    // Nobody was in ESI here before that day.
    expect(both('2027-01', person([basic(18_000), basic(23_000, '2027-01-01')]), since)).toBe('PF_AND_PENSION OUT');
  });

  it('for days on which the person does not work here', () => {
    const left = who({ exitDate: parseDay('2027-01-20') });
    expect([both('2027-01', left), both('2027-02', left)]).toEqual(['PF_AND_PENSION IN', '- -']);
    // Left, and nobody knows when, with pay that still runs.
    expect(both('2027-01', who({ status: 'EXITED' }))).toBe('- -');
    expect(both('2027-01', who({ joiningDate: parseDay('2027-02-01') }))).toBe('- -');
  });

  it('for days without pay', () => {
    expect(both('2027-01', person([]))).toBe('- -');
    expect(both('2027-01', person([entry('union', 100, '2025-01-01')]))).toBe('- -');
    expect(both('2027-01', person([basic(18_000, '2027-01-31')]))).toBe('PF_AND_PENSION IN');
    // A percentage goes on, and the part it is of has ended.
    const percentage = entry('rent', 40, '2027-01-01', { unit: 'PERCENT' });
    const ended = (amount: number) => entry('basic', amount, '2025-01-01', { ends: ['2027-01-31', '2027-01-20'] });
    expect(both('2027-02', person([ended(18_000), percentage]))).toBe('- -');
    // Nor do such days bring anybody in who earns more on the others.
    const out = { pf: [pf('2027-01', 'OUT', { proposed: null })], esi: [esi('2027-01', 'OUT', { proposed: null })] };
    expect(openFor(person([ended(30_000), percentage, basic(30_000, '2027-02-10')], out), '2027-01')).toEqual({ pf: null, esi: null });
  });

  it('for somebody who is not paid through payroll, from that month on', () => {
    const partner = who({ notPaidFrom: monthStart('2027-02') });
    expect([both('2027-01', partner), both('2027-02', partner), both('2027-03', partner)]).toEqual(['PF_AND_PENSION IN', '- -', '- -']);
  });
});

it('while a part of the pay has no kind, HR has to say that first', () => {
  const special = (from: string, lastDay: string) => entry('special', 1_000, from, { ends: [lastDay, lastDay] });
  const inJanuary = person([basic(18_000), basic(19_000, '2027-01-15'), special('2027-01-10', '2027-01-20')]);
  const why = 'Special pay has no kind yet, so nobody can say which wages count. Set it under Pay parts first.';
  for (const proposalOf of [pfProposal, esiProposal]) {
    expect(proposalOf(inJanuary, company, monthStart('2027-01'))).toEqual({ cover: null, until: null, why });
    expect(proposalOf(inJanuary, company, monthStart('2027-02'))!.cover).not.toBeNull();
  }
  // Nor can anybody say whether somebody who is above the ESI limit now was within it then.
  const until = person([basic(23_000), special('2025-01-01', '2027-01-31')]);
  expect(esiProposal(until, company, monthStart('2027-02'))!.cover).toBeNull();
});

describe('the cover of a month', () => {
  it('is the newest one up to it, and before the first one the first one', () => {
    const covers = [pf('2027-06', 'PF_ONLY'), pf('2027-02', 'PF_AND_PENSION')];
    expect(['2027-01', '2027-02', '2027-05', '2027-06', '2028-01'].map((month) => pfIn(covers, monthStart(month))!.cover)).toEqual(['PF_AND_PENSION', 'PF_AND_PENSION', 'PF_AND_PENSION', 'PF_ONLY', 'PF_ONLY']);
    expect([pfIn([], monthStart('2027-01')), esiIn([], monthStart('2027-01'))]).toEqual([null, null]);
  });

  it('whoever is in ESI until the end of a half-year is out after it', () => {
    const covers = [esi('2027-01', 'IN'), esi('2027-03', 'UNTIL_PERIOD_END', { until: parseDay('2027-03-31') })];
    expect(['2027-02', '2027-03', '2027-04'].map((month) => inShort(esiIn(covers, monthStart(month))!))).toEqual(['IN', 'UNTIL_PERIOD_END 2027-03-31', 'OUT']);
  });
});

describe('when HR is asked', () => {
  it('from the month that is looked at to the next one, or to that month when it is later', () => {
    const span = (from: string, today: string) => Object.values(coverSpan(monthStart(from), parseDay(today))).map(monthText);
    expect(span('2027-01', '2026-12-25')).toEqual(['2027-01', '2027-01']);
    expect(span('2027-01', '2027-03-31')).toEqual(['2027-01', '2027-04']);
    expect(span('2027-04', '2027-01-03')).toEqual(['2027-04', '2027-04']);
  });

  it('about the first month without a decision, for PF and for ESI apart', () => {
    const who = person([basic(18_000)]);
    const month = monthStart('2027-01');
    expect(openCovers(who, company, month, month)).toEqual({
      pf: { month, cover: 'PF_AND_PENSION', until: null, why: '₹18,000 a month counts, at most ₹25,000.' },
      esi: { month, cover: 'IN', until: null, why: '₹18,000 a month counts, at most ₹21,000.' },
    });
    expect(openFor({ ...who, pf: [pf('2027-01', 'PF_AND_PENSION')] }, '2027-01')).toEqual({ pf: null, esi: '2027-01 IN' });
    const joinsLater = person([basic(18_000, '2027-03-10')], { joiningDate: parseDay('2027-03-10') });
    expect(openFor(joinsLater, '2027-01')).toEqual({ pf: '2027-03 PF_AND_PENSION', esi: '2027-03 IN' });
  });

  it('not again for a month before the one it was decided for', () => {
    const who = person([basic(18_000)], { pf: [pf('2027-02', 'PF_AND_PENSION')], esi: [esi('2027-02', 'IN')] });
    expect(openFor(who, '2027-01')).toEqual({ pf: null, esi: null });
  });

  it('not again while the server can only ask', () => {
    const answered = person([basic(30_000)], { pf: [pf('2027-01', 'PF_ONLY', { proposed: null })], esi: [esi('2027-01', 'OUT', { proposed: null })] });
    const withoutKind = person([basic(18_000), entry('special', 1_000, '2027-02-01')], { pf: [pf('2027-01', 'PF_AND_PENSION')], esi: [esi('2027-01', 'IN')] });
    for (const who of [answered, withoutKind]) expect(openFor(who, '2027-01')).toEqual({ pf: null, esi: null });
  });

  it('not again about what HR decided against; for ESI until the law looks again on 1 April', () => {
    const who = person([basic(18_000)], { pf: [pf('2027-01', 'OUT', { proposed: 'PF_AND_PENSION' })], esi: [esi('2027-01', 'OUT', { proposed: 'IN' })] });
    expect(openFor(who, '2027-01', '2027-03')).toEqual({ pf: null, esi: null });
    expect(openFor(who, '2027-01')).toEqual({ pf: null, esi: '2027-04 IN' });
  });

  it('again when something else is proposed than what HR decided against', () => {
    const lowered = person([basic(19_500), basic(23_000, '2026-12-01'), basic(20_000, '2027-02-01')], { esi: [esi('2027-01', 'OUT', { proposed: 'UNTIL_PERIOD_END' })] });
    expect(openFor(lowered, '2027-01').esi).toBe('2027-02 IN');
    const turns58 = person([basic(18_000)], { dateOfBirth: parseDay('1969-02-10'), pf: [pf('2027-01', 'OUT', { proposed: 'PF_AND_PENSION' })] });
    expect(openFor(turns58, '2027-01').pf).toBe('2027-03 PF_ONLY');
  });

  it('again about the same month when the pay was put right and something else follows from it', () => {
    const lower = person([basic(24_000)], { pf: [pf('2027-01', 'PF_ONLY', { proposed: null })] });
    expect(openFor(lower, '2027-01').pf).toBe('2027-01 PF_AND_PENSION');
    const raisedInJanuary = person([basic(18_000), basic(23_000, '2027-01-01')], { esi: [esi('2027-01', 'OUT', { proposed: null })] });
    expect(openFor(raisedInJanuary, '2027-01').esi).toBe('2027-01 UNTIL_PERIOD_END 2027-03-31');
    // The same raise, taken out and entered again in the next half-year: in ESI until a later day.
    const enteredAgain = [entry('basic', 23_000, '2027-03-01', { on: '2027-03-10', takenOut: '2027-03-12' }), basic(23_000, '2027-03-01', '2027-04-20')];
    const who = person([basic(18_000), ...enteredAgain], { esi: [esi('2027-01', 'IN'), esi('2027-03', 'UNTIL_PERIOD_END', { until: parseDay('2027-03-31') })] });
    expect(openFor(who, '2027-01').esi).toBe('2027-03 UNTIL_PERIOD_END 2027-09-30');
  });
});

describe('what HR may choose', () => {
  const reasonNeeded = refusal('reason', 'Write why you decide this.');
  const notRegistered = (scheme: string) => expect.objectContaining({ status: 409, response: { code: 'NOT_REGISTERED', message: `The company is not registered for ${scheme}. Enter it on Pay setup first.` } });
  const usual = person([basic(18_000)]);

  describe('for PF', () => {
    const choose = (who: CoverPerson, sent: SentPf, month = '2027-01') => checkedPf(who, company, monthStart(month), sent);

    it('what is proposed without a reason, and something else only with one', () => {
      expect(choose(usual, { cover: 'PF_AND_PENSION', ...CEILING, reason: null })).toEqual({ cover: 'PF_AND_PENSION', ...CEILING, proposed: 'PF_AND_PENSION' });
      for (const cover of ['PF_ONLY', 'OUT'] as const) {
        expect(() => choose(usual, { cover, ...CEILING, reason: null })).toThrow(reasonNeeded);
        expect(choose(usual, { cover, ...CEILING, reason: 'Apprentice' })).toEqual({ cover, ...CEILING, proposed: 'PF_AND_PENSION' });
      }
    });

    it('any answer without a reason when the server can only ask, but for full pay', () => {
      const asked = person([basic(30_000)]);
      for (const cover of ['PF_AND_PENSION', 'PF_ONLY', 'OUT'] as const) expect(choose(asked, { cover, ...CEILING, reason: null })).toEqual({ cover, ...CEILING, proposed: null });
      expect(() => choose(asked, { cover: 'PF_ONLY', ...FULL_PAY, reason: null })).toThrow(reasonNeeded);
      expect(choose(asked, { cover: 'PF_ONLY', ...FULL_PAY, reason: 'Asked for it in writing' })).toEqual({ cover: 'PF_ONLY', ...FULL_PAY, proposed: null });
    });

    it('full pay, with a reason while it is new, and for the company only together with the employee', () => {
      const onlyEmployee = { employeeOn: 'FULL_PAY', employerOn: 'CEILING' } as const;
      for (const on of [onlyEmployee, FULL_PAY]) expect(() => choose(usual, { cover: 'PF_AND_PENSION', ...on, reason: null })).toThrow(reasonNeeded);
      expect(choose(usual, { cover: 'PF_AND_PENSION', ...FULL_PAY, reason: 'Asked for it in writing' })).toEqual({ cover: 'PF_AND_PENSION', ...FULL_PAY, proposed: 'PF_AND_PENSION' });
      expect(() => choose(usual, { cover: 'PF_AND_PENSION', employeeOn: 'CEILING', employerOn: 'FULL_PAY', reason: 'x' })).toThrow(refusal('employerOn', 'The company pays on full pay only when the employee does.'));

      const inMarch = (now: Partial<PfLine>, on: Partial<SentPf>) => choose(person([basic(18_000)], { pf: [pf('2027-01', 'PF_AND_PENSION', now)] }), { cover: 'PF_AND_PENSION', reason: null, ...on }, '2027-03');
      expect(inMarch(FULL_PAY, FULL_PAY)).toMatchObject(FULL_PAY);
      expect(inMarch(FULL_PAY, CEILING)).toMatchObject(CEILING);
      expect(() => inMarch(onlyEmployee, FULL_PAY)).toThrow(reasonNeeded);
    });

    it('a yes to the proposal keeps what each side pays on, and nobody who is out is on full pay', () => {
      const turned58 = person([basic(40_000)], { dateOfBirth: parseDay('1969-02-10'), pf: [pf('2027-01', 'PF_AND_PENSION', FULL_PAY), pf('2027-02', 'PF_AND_PENSION', { ...FULL_PAY, proposed: null })] });
      expect(choose(turned58, { cover: 'PF_ONLY', reason: null }, '2027-03')).toEqual({ cover: 'PF_ONLY', ...FULL_PAY, proposed: 'PF_ONLY' });
      expect(choose(usual, { cover: 'PF_AND_PENSION', reason: null })).toMatchObject(CEILING);
      expect(choose(turned58, { cover: 'OUT', ...FULL_PAY, reason: 'Left the scheme' }, '2027-03')).toEqual({ cover: 'OUT', ...CEILING, proposed: 'PF_ONLY' });
    });

    it('no pension from the month after the 58th birthday on', () => {
      const old = person([basic(18_000)], { dateOfBirth: parseDay('1969-03-14') });
      expect(choose(old, { cover: 'PF_AND_PENSION', ...CEILING, reason: null }, '2027-03')).toMatchObject({ cover: 'PF_AND_PENSION', proposed: null });
      expect(() => choose(old, { cover: 'PF_AND_PENSION', ...CEILING, reason: 'x' }, '2027-04')).toThrow(refusal('cover', '58 since 14 March 2027: pension has ended. Choose PF without pension.'));
    });

    it('nothing while the company is not registered', () => {
      expect(() => checkedPf(usual, { ...company, pfSince: null }, monthStart('2027-01'), { cover: 'OUT', ...CEILING, reason: null })).toThrow(notRegistered('PF'));
    });
  });

  describe('for ESI', () => {
    const choose = (who: CoverPerson, cover: HrEsiCoverKind, reason: string | null = null, month = '2027-01') => checkedEsi(who, company, monthStart(month), { cover, reason });

    it('in or out within the limit; until the end of the half-year or out above it', () => {
      const raised = person([basic(19_500), basic(23_000, '2026-12-01')]);
      expect(choose(usual, 'IN')).toEqual({ cover: 'IN', until: null, proposed: 'IN' });
      expect(() => choose(usual, 'OUT')).toThrow(reasonNeeded);
      expect(choose(usual, 'OUT', 'Insured elsewhere')).toEqual({ cover: 'OUT', until: null, proposed: 'IN' });
      expect(() => choose(usual, 'UNTIL_PERIOD_END', 'x')).toThrow(refusal('cover', '₹18,000 a month counts, at most ₹21,000. Choose in ESI, or not in ESI.'));

      expect(choose(raised, 'UNTIL_PERIOD_END')).toEqual({ cover: 'UNTIL_PERIOD_END', until: parseDay('2027-03-31'), proposed: 'UNTIL_PERIOD_END' });
      expect(choose(raised, 'OUT', 'x')).toEqual({ cover: 'OUT', until: null, proposed: 'UNTIL_PERIOD_END' });
      expect(() => choose(raised, 'IN', 'x')).toThrow(refusal('cover', '₹23,000 a month counts, more than ₹21,000. Choose until the end of the half-year, or not in ESI.'));
    });

    it('anything without a reason when the server can only ask', () => {
      const years = person([basic(23_000)]);
      expect(choose(years, 'OUT')).toEqual({ cover: 'OUT', until: null, proposed: null });
      expect(choose(years, 'UNTIL_PERIOD_END')).toEqual({ cover: 'UNTIL_PERIOD_END', until: parseDay('2027-03-31'), proposed: null });
      // Without a limit all three are possible.
      for (const [cover, until] of [['IN', null], ['UNTIL_PERIOD_END', parseDay('2027-03-31')], ['OUT', null]] as const) expect(choose(years, cover, null, '2026-10')).toEqual({ cover, until, proposed: null });
    });

    it('until the end of the half-year in which the raise was entered, also against the proposal', () => {
      const who = person([basic(18_000), basic(23_000, '2027-03-01', '2027-04-20')], { esi: [esi('2027-01', 'OUT', { proposed: 'IN' })] });
      expect(choose(who, 'UNTIL_PERIOD_END', 'Was in ESI until now', '2027-03')).toEqual({ cover: 'UNTIL_PERIOD_END', until: parseDay('2027-09-30'), proposed: 'OUT' });
    });

    it('nothing while the company is not registered', () => {
      expect(() => checkedEsi(usual, { ...company, esiSince: null }, monthStart('2027-01'), { cover: 'OUT', reason: null })).toThrow(notRegistered('ESI'));
    });
  });
});
