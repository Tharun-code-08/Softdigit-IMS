import type { HrPayroll } from '@prisma/client';
import { PAY_LAW } from '../../hr-settings/law-rows.testing';
import { parseDay } from '../pay-lines';
import { monthStart } from '../pay-months';
import type { PartFacts } from './pay-parts';
import { missingFor, registrationWarnings, startProblems, type MonthFacts, type SetupFacts, type StartFacts } from './start-check';

type Person = SetupFacts['people'][number];
type Line = StartFacts['lines'][number];

const idOf = (name: string) => name.toLowerCase();
const january = monthStart('2027-01');

const person = (name: string, more: Partial<Person> = {}): Person =>
  ({ id: idOf(name), name, status: 'ACTIVE', isActive: true, joiningDate: parseDay('2024-03-04'), exitDate: null, homeShops: [{ validFrom: null, shopId: 'main' }], apprentice: false, ...more });
/** Somebody who belongs to a shop from each of these days on; the first one holds from any day. */
const moves = (name: string, ...shops: [string | null, string | null][]) => person(name, { homeShops: shops.map(([from, shopId]) => ({ validFrom: from ? parseDay(from) : null, shopId })) });
const shop = (name: string, more: Partial<SetupFacts['shops'][number]> = {}) => ({ id: idOf(name), name, state: 'TN', localBodyId: 'chennai', ...more });
const place = (name: string, ...confirmedFrom: string[]) => ({ id: idOf(name), name, rates: confirmedFrom.map((from) => ({ validFrom: parseDay(from) })) });
const payroll = (more: Partial<HrPayroll> = {}) => ({ defaultShopId: 'main', pfRegistered: true, esiRegistered: true, ...more }) as HrPayroll;

/** A company that has entered everything. */
const entered = (more: Partial<MonthFacts> = {}): MonthFacts => ({
  rules: [{ key: 'DAYS_FROM', value: 'TYPED', validFrom: parseDay('2026-10-01') }], law: PAY_LAW, payroll: payroll(),
  people: [person('Asha')], shops: [shop('Main')], places: [place('Chennai', '2026-10-01')], undecided: [], withoutTotals: [], ...more,
});

describe('what HR still has to enter', () => {
  const missing = (more: Partial<MonthFacts>, firstDay = january) => missingFor(entered(more), firstDay).map(({ code, text }) => [code, text]);

  it('is nothing once everything is there', () => expect(missing({})).toEqual([]));

  it('where the days come from, on the first day', () => {
    const open = [['DAYS_FROM', 'Nobody has chosen yet where the days of a month come from.']];
    const from = (day: string) => ({ rules: [{ key: 'DAYS_FROM', value: 'TYPED', validFrom: parseDay(day) }] });
    expect(missing({ rules: [{ key: 'NEW_PHONE', value: 'FLAG', validFrom: parseDay('2026-10-01') }] })).toEqual(open);
    expect(missing(from('2027-02-01'))).toEqual(open);
    expect(missing(from('2027-01-01'))).toEqual([]);
  });

  it('whether the company is registered, also when it is not', () => {
    const open = [['PF_ESI', 'Say whether the company is registered for PF and for ESI.']];
    expect(missing({ payroll: payroll({ pfRegistered: null }) })).toEqual(open);
    expect(missing({ payroll: payroll({ esiRegistered: null }) })).toEqual(open);
    expect(missing({ payroll: payroll({ pfRegistered: false, esiRegistered: false }) })).toEqual([]);
  });

  it('a default shop, whether or not somebody needs it', () => {
    const none = { payroll: payroll({ defaultShopId: null }) };
    expect(missing(none)).toEqual([['DEFAULT_SHOP', 'Choose a default shop.']]);
    expect(missing({ ...none, people: [person('Asha'), moves('Bala', [null, null])] })).toEqual([['DEFAULT_SHOP', 'Bala has no shop. Choose a default shop.']]);
    expect(missing({ ...none, people: [moves('Bala', [null, null]), moves('Asha', [null, null])] })).toEqual([['DEFAULT_SHOP', 'Asha and Bala have no shop. Choose a default shop.']]);
    // Asha has one on the first day, and Bala on his first day after it.
    const later = { ...moves('Bala', [null, null], ['2027-02-15', 'main']), joiningDate: parseDay('2027-02-15') };
    expect(missing({ ...none, people: [moves('Asha', [null, null], ['2026-12-10', 'main']), later] })).toEqual([['DEFAULT_SHOP', 'Choose a default shop.']]);
  });

  it('the state and the place of a shop: without a state it is in Tamil Nadu', () => {
    const people = [person('Asha'), moves('Bala', [null, 'second'])];
    const outside = (names: string) => [['OTHER_STATE', `${names} outside Tamil Nadu. The new payroll knows only the rules of Tamil Nadu.`]];
    const withoutPlace = (names: string) => [['SHOP_PLACE', `${names} no town or village yet.`]];
    const [elsewhere, here, unsaid] = ['KA', 'TN', null].map((state) => ({ state, localBodyId: null }));
    expect(missing({ people, shops: [shop('Main'), shop('Second', elsewhere)] })).toEqual(outside('Second is'));
    expect(missing({ people, shops: [shop('Second', elsewhere), shop('Main', elsewhere)] })).toEqual(outside('Main and Second are'));
    expect(missing({ people, shops: [shop('Main'), shop('Second', here)] })).toEqual(withoutPlace('Second has'));
    expect(missing({ people, shops: [shop('Second', unsaid), shop('Main', here)] })).toEqual(withoutPlace('Main and Second have'));
  });

  it('the amounts of a place, from the half-year of the first month or an earlier one', () => {
    const open = (names: string, from = '1 October 2026') => [['PLACE_OPEN', `Nobody has confirmed the amounts of ${names} for the half-year from ${from}.`]];
    expect(missing({ places: [place('Chennai')] })).toEqual(open('Chennai'));
    expect(missing({ places: [place('Chennai', '2027-04-01')] })).toEqual(open('Chennai'));
    expect(missing({ places: [place('Chennai', '2027-04-01')] }, monthStart('2027-04'))).toEqual([]);
    expect(missing({ places: [place('Chennai', '2027-10-01')] }, monthStart('2027-05'))).toEqual(open('Chennai', '1 April 2027'));
    // Confirmed once, the amounts hold until others come.
    expect(missing({ places: [place('Chennai', '2026-10-01')] }, monthStart('2027-12'))).toEqual([]);
    // Only the places of the shops that count.
    expect(missing({ places: [place('Chennai', '2026-10-01'), place('Madurai')] })).toEqual([]);
    const inBoth = { people: [person('Asha'), moves('Bala', [null, 'second'])], shops: [shop('Main'), shop('Second', { localBodyId: 'madurai' })] };
    expect(missing({ ...inBoth, places: [place('Madurai'), place('Chennai')] })).toEqual(open('Chennai and Madurai'));
  });

  describe('about the shops of the people who work from the first month on', () => {
    /** The shops that count, by asking which have no place. */
    const shopsOf = (people: Person[], more: Partial<SetupFacts> = {}, firstDay = january) => {
      const open = missing({ people, shops: ['Main', 'Second', 'Third', 'Fourth'].map((name) => shop(name, { localBodyId: null })), ...more }, firstDay);
      return open.map(([, text]) => text.replace(/ (has|have) no town or village yet\.$/, '')).join();
    };

    it.each([
      ['works here', {}, 'Main'],
      ['starts after the first day', { joiningDate: parseDay('2027-03-01') }, 'Main'],
      ['has the last day on the first day', { exitDate: january }, 'Main'],
      ['left before it', { exitDate: parseDay('2026-12-31') }, ''],
      ['left, and nobody knows when', { status: 'EXITED' }, ''],
    ] as [string, Partial<Person>, string][])('somebody who %s: %j', (_, more, shops) => expect(shopsOf([person('Asha', more)])).toBe(shops));

    it('the shop on the first day of the half-year counts, because its place gets the professional tax, and so does every later one', () => {
      expect(shopsOf([moves('Asha', [null, 'fourth'], ['2026-09-15', 'main'], ['2026-12-01', 'second'], ['2027-03-01', 'third'])])).toBe('Main, Second and Third');
      // In a first month of April the half-year begins with it.
      expect(shopsOf([moves('Asha', [null, 'main'], ['2026-12-01', 'second'])], {}, monthStart('2027-04'))).toBe('Second');
      // Somebody who came during the half-year never worked for the first shop, and nobody goes to another one after the last day.
      expect(shopsOf([{ ...moves('Asha', [null, 'main'], ['2026-12-15', 'second']), joiningDate: parseDay('2026-12-15') }])).toBe('Second');
      expect(shopsOf([{ ...moves('Asha', [null, 'main'], ['2027-03-01', 'second']), exitDate: parseDay('2027-02-28') }])).toBe('Main');
    });

    it('whoever has no shop counts for the default shop', () => {
      const bySecond = { payroll: payroll({ defaultShopId: 'second' }) };
      expect(shopsOf([moves('Asha', [null, null])], bySecond)).toBe('Second');
      expect(shopsOf([person('Asha')], bySecond)).toBe('Main');
    });
  });

  it('who is in PF and in ESI, with the page where HR decides it for that month', () => {
    const undecided = ['Asha Rao', 'Bala Kumar', 'Chitra', 'Devi'].map((name) => ({ id: idOf(name), name }));
    const open = (text: string, month: string) => [{ code: 'COVERS_OPEN', text: `Nobody has decided yet about PF or ESI of ${text}.`, link: `/hr/payroll/covers?month=${month}&show=open` }];
    expect(missingFor(entered({ undecided }), january)).toEqual(open('Asha Rao, Bala Kumar and 2 more', '2027-01'));
    expect(missingFor(entered({ undecided: undecided.slice(2, 3) }), monthStart('2027-04'))).toEqual(open('Chitra', '2027-04'));
  });

  it('who has no opening totals up to the day before, with the page where they are entered', () => {
    const withoutTotals = ['Asha Rao', 'Bala Kumar'].map((name) => ({ id: idOf(name), name }));
    const open = (text: string, month: string) => [{ code: 'OPENING_TOTALS', text, link: `/hr/payroll/opening?month=${month}&show=missing` }];
    expect(missingFor(entered({ withoutTotals }), january)).toEqual(open('Asha Rao and Bala Kumar have no opening totals up to 31 December 2026.', '2027-01'));
    expect(missingFor(entered({ withoutTotals: withoutTotals.slice(0, 1) }), monthStart('2027-04'))).toEqual(open('Asha Rao has no opening totals up to 31 March 2027.', '2027-04'));
  });

  it('what has no account in the books', () => {
    const open = (text: string) => [{ code: 'BOOK_ACCOUNTS', text, link: null }];
    expect(missingFor(entered({ withoutAccount: ['Net salary', 'PF Payable'] }), january)).toEqual(open('Net salary and PF Payable have no account in the books yet.'));
    expect(missingFor(entered({ withoutAccount: ['Net salary'] }), january)).toEqual(open('Net salary has no account in the books yet.'));
    expect(missingFor(entered({ withoutAccount: [] }), january)).toEqual([]);
  });

  it('is told all at once, in this order', () => {
    const people = [moves('Asha', [null, null]), person('Bala'), moves('Chitra', [null, 'second']), moves('Devi', [null, 'third'])];
    const shops = [shop('Main'), shop('Second', { state: 'KA', localBodyId: null }), shop('Third', { localBodyId: null })];
    expect(missingFor({ rules: [], law: PAY_LAW, payroll: null, people, shops, places: [place('Chennai')], undecided: people, withoutTotals: people }, january).map(({ code }) => code))
      .toEqual(['DAYS_FROM', 'PF_ESI', 'DEFAULT_SHOP', 'OTHER_STATE', 'SHOP_PLACE', 'PLACE_OPEN', 'COVERS_OPEN', 'OPENING_TOTALS']);
  });
});

describe('what stops the start', () => {
  const basic: Line['part'] = { id: 'basic', name: 'Basic pay', type: 'EARNING', kind: 'BASIC', wageGroup: 'FULL' };
  const deduction = (name: string, kind: PartFacts['kind']): Line['part'] => ({ id: idOf(name), name, type: 'DEDUCTION', kind, wageGroup: null });
  const [pf, esi, union] = [deduction('PF', 'OLD_STATUTORY'), deduction('ESI', 'OLD_STATUTORY'), deduction('Union fee', 'UNION')];
  const line = (name: string, part = basic, more: Partial<Line> = {}): Line =>
    ({ part, person: { id: idOf(name), name, exitDate: null }, payType: 'MONTHLY', effectiveFrom: parseDay('2026-01-01'), effectiveTo: null, endReason: null, ...more });
  const problems = (more: Partial<StartFacts>) => startProblems({ ...entered(), runs: [], lines: [line('Asha')], ...more }, january).map(({ code, text, link }) => [code, text, link]);
  const until = (lastDay: string) => ({ effectiveTo: parseDay(lastDay), endReason: 'REMOVED' }) as const;

  it('is nothing once everything is there', () => expect(problems({})).toEqual([]));

  it('a run for the first month or a later one, and each draft', () => {
    const run = (month: string, status: StartFacts['runs'][number]['status']) => ({ month: monthStart(month), status });
    const exists = (last: string, next: string, month: string) => [['RUN_EXISTS', `The last run is for ${last}. Start with ${next} or a later month.`, `/hr/payroll/runs/${month}`]];
    expect(problems({ runs: [run('2026-12', 'PAID'), run('2026-11', 'DRAFT')] })).toEqual([]);
    for (const status of ['REVIEW', 'APPROVED', 'PAID'] as const) expect(problems({ runs: [run('2027-01', status)] })).toEqual(exists('January 2027', 'February 2027', '2027-01'));
    expect(problems({ runs: [run('2027-12', 'PAID'), run('2027-03', 'PAID')] })).toEqual(exists('December 2027', 'January 2028', '2027-12'));
    // The start deletes a draft, once that is confirmed.
    expect(problems({ runs: [run('2027-02', 'DRAFT'), run('2027-01', 'DRAFT')] })).toEqual([
      ['DRAFT_EXISTS', 'There is a draft for January 2027. The start deletes it, with everything typed into it.', '/hr/payroll/runs/2027-01'],
      ['DRAFT_EXISTS', 'There is a draft for February 2027. The start deletes it, with everything typed into it.', '/hr/payroll/runs/2027-02'],
    ]);
  });

  it('a part in use without a kind', () => {
    const [rent, special] = [{ ...basic, id: 'hra', name: 'HRA', kind: null, wageGroup: null }, { ...basic, id: 'special', name: 'Special pay', kind: null, wageGroup: null }];
    const open = (text: string) => [['PART_NOT_SET', text, '/hr/payroll/components']];
    expect(problems({ lines: [line('Asha', rent)] })).toEqual(open('HRA has no kind yet.'));
    expect(problems({ lines: [line('Asha', special), line('Asha', rent), line('Bala', rent)] })).toEqual(open('HRA and Special pay have no kind yet.'));
    // Paid on the first day or later.
    expect(problems({ lines: [line('Asha', rent, until('2027-01-01'))] })).toEqual(open('HRA has no kind yet.'));
    expect(problems({ lines: [line('Asha', rent, { effectiveFrom: parseDay('2027-06-01') })] })).toEqual(open('HRA has no kind yet.'));
    expect(problems({ lines: [line('Asha', rent, until('2026-12-31'))] })).toEqual([]);
    expect(problems({ lines: [line('Asha', rent, { endReason: 'CORRECTED' })] })).toEqual([]);
    const lastDay = (day: string) => ({ person: { id: 'asha', name: 'Asha', exitDate: parseDay(day) } });
    // Somebody who has left too: the pay counts again when the last day is taken back.
    for (const day of ['2026-12-31', '2027-01-01']) expect(problems({ lines: [line('Asha', rent, lastDay(day))] })).toEqual(open('HRA has no kind yet.'));
  });

  it('a typed PF, ESI, tax or advance deduction, by the number of people', () => {
    const open = (people: string) => [['OLD_DEDUCTIONS', `${people} a typed PF, ESI, tax or advance deduction from 1 January 2027 on. It would be taken twice.`, null]];
    expect(problems({ lines: [line('Asha', pf), line('Asha', esi)] })).toEqual(open('1 person still has'));
    expect(problems({ lines: [line('Asha', pf), line('Bala', esi), line('Bala', basic)] })).toEqual(open('2 people still have'));
    expect(problems({ lines: [line('Asha', pf, until('2026-12-31'))] })).toEqual([]);
  });

  it('any other deduction that is typed per hour, for each person once', () => {
    const hourly = { payType: 'HOURLY' } as const;
    const open = (name: string, month = 'January 2027') => ['HOURLY_DEDUCTION', `Union fee of ${name} is still per hour in ${month}. Set it per month from 1 ${month} on.`, `/hr/payroll/structures?employee=${idOf(name)}`];
    const raised = [line('Asha', union, { ...hourly, ...until('2027-01-31') }), line('Asha', union, { ...hourly, effectiveFrom: parseDay('2027-02-01') })];
    expect(problems({ lines: [line('Bala', union, hourly), ...raised, line('Chitra', union), line('Asha', basic, hourly)] })).toEqual([open('Asha'), open('Bala')]);
    // One that is only planned, from its own first day.
    expect(problems({ lines: [line('Asha', union, { ...hourly, effectiveFrom: parseDay('2027-06-01') })] })).toEqual([open('Asha', 'June 2027')]);
    const gone = { person: { id: 'asha', name: 'Asha', exitDate: parseDay('2026-12-31') } };
    expect(problems({ lines: [line('Asha', union, { ...hourly, ...gone }), line('Asha', pf, gone)] })).toEqual([]);
    // One that ends with the start, and one whose kind nobody knows yet.
    expect(problems({ lines: [line('Asha', pf, hourly)] }).map(([code]) => code)).toEqual(['OLD_DEDUCTIONS']);
    expect(problems({ lines: [line('Asha', deduction('Fee', null), hourly)] }).map(([code]) => code)).toEqual(['PART_NOT_SET']);
  });

  it('everything that is missing in the setup, after the rest', () => {
    const runs = [{ month: january, status: 'DRAFT' }, { month: monthStart('2027-02'), status: 'PAID' }] as const;
    const lines = [line('Asha', { ...basic, kind: null, wageGroup: null }), line('Asha', pf), line('Asha', union, { payType: 'HOURLY' })];
    expect(problems({ runs: [...runs], lines, rules: [], payroll: payroll({ pfRegistered: null }) }).map(([code, text]) => (code === 'SETUP_OPEN' ? text : code))).toEqual([
      'RUN_EXISTS', 'DRAFT_EXISTS', 'PART_NOT_SET', 'OLD_DEDUCTIONS', 'HOURLY_DEDUCTION',
      'Nobody has chosen yet where the days of a month come from.', 'Say whether the company is registered for PF and for ESI.',
    ]);
  });
});

describe('the warning before a company has to register', () => {
  const today = parseDay('2026-12-24');
  const staff = (count: number) => Array.from({ length: count }, (_, at) => person(`P${at}`));
  const warnings = (people: Person[], more: Partial<HrPayroll> | null) => registrationWarnings(entered({ people, payroll: more && payroll(more) }), today);
  const warning = (count: number, limit: number, what: string) => `${count} people work here. From ${limit} on the company has to register for ${what}, and it stays registered with fewer.`;

  it('comes from two people before the limit on, for PF and for ESI', () => {
    const [noPf, noEsi, neither] = [{ pfRegistered: false }, { esiRegistered: false }, { pfRegistered: false, esiRegistered: false }];
    expect([17, 18, 20].map((count) => warnings(staff(count), noPf))).toEqual([[], [warning(18, 20, 'PF')], [warning(20, 20, 'PF')]]);
    expect([7, 8, 10].map((count) => warnings(staff(count), noEsi))).toEqual([[], [warning(8, 10, 'ESI')], [warning(10, 10, 'ESI')]]);
    expect(warnings(staff(18), neither)).toEqual([warning(18, 20, 'PF'), warning(18, 10, 'ESI')]);
  });

  it('not for a company that is registered, or has not said it yet', () => {
    for (const more of [{}, { pfRegistered: null, esiRegistered: null }, null]) expect(warnings(staff(30), more)).toEqual([]);
  });

  it('counts who works today, and apprentices only for ESI', () => {
    const gone = [person('Asha', { exitDate: parseDay('2026-12-23') }), person('Bala', { joiningDate: parseDay('2026-12-25') })];
    expect(warnings([...staff(17), ...gone], { pfRegistered: false })).toEqual([]);
    expect(warnings([...staff(17), person('Asha', { apprentice: true })], { pfRegistered: false, esiRegistered: false })).toEqual([warning(18, 10, 'ESI')]);
  });
});
