import { describe, expect, it } from 'vitest';
import { acceptRequest, esiAsked, esiRequest, factNotes, factProblems, factRows, factsFormOf, factsRequest, isPaidHere, monthsFor, NOTHING_DECIDED, notAccepted, notPaidOptions, pfAsked, pfRequest, startMonth, type FactsForm } from './cover-form';
import type { PayFacts } from './employee-pay-types';
import type { EsiDecision, OpenCover, PfDecision, PfKind } from './pay-types';

const MONTHS = ['2026-12', '2027-01', '2027-02', '2027-03', '2027-04', '2027-05', '2027-06', '2027-07'];
const pf = (more: Partial<PfDecision> = {}): PfDecision => ({ month: '2027-01', state: 'CURRENT', cover: 'PF_AND_PENSION', employeeOn: 'CEILING', employerOn: 'CEILING', reason: null, by: 'Meena Iyer', at: '2026-12-20T06:00:00.000Z', ...more });
const esi = (more: Partial<EsiDecision> = {}): EsiDecision => ({ month: '2027-01', state: 'CURRENT', cover: 'IN', until: null, reason: null, by: 'Meena Iyer', at: '2026-12-20T06:00:00.000Z', ...more });
const open = (more: Partial<OpenCover<PfKind>> = {}): OpenCover<PfKind> => ({ month: '2027-01', cover: 'PF_AND_PENSION', until: null, why: '₹14,000 a month counts.', asksBefore: false, ...more });
const typed = (more: object) => ({ ...NOTHING_DECIDED, ...more });

describe('the months of a decision', () => {
  it('begin with the first one of the new payroll, and not before the person joins', () => {
    expect([monthsFor(MONTHS, '2027-01', '2026-01-05')[0], monthsFor(MONTHS, '2027-01', '2027-03-15')[0], monthsFor(MONTHS, null, null)[0]]).toEqual(['2027-01', '2027-03', '2026-12']);
  });

  it('open at what is asked, then at the month of the page, then at this one', () => {
    const start = (asked: string, of: { month: string } | null, today = '2027-05-10', months = MONTHS) => startMonth(months, of, asked, today);
    expect([start('2027-04', { month: '2027-02' }), start('2027-04', null), start('', null), start('', { month: '2025-01' }), start('', null, '2028-01-01'), start('', null, '2027-05-10', [])]).toEqual(['2027-02', '2027-04', '2027-05', '2027-05', '2026-12', '']);
  });
});

describe('deciding about PF', () => {
  const covers = [pf({ month: '2027-07', state: 'COMING', cover: 'PF_ONLY' }), pf({ month: '2027-03', employeeOn: 'FULL_PAY' }), pf({ state: 'PAST', cover: 'OUT' })];

  it('starts from what is proposed, or from what holds in the month', () => {
    expect(pfAsked({ covers: [], open: open() }, NOTHING_DECIDED, '2027-01')).toMatchObject({ month: '2027-01', cover: 'PF_AND_PENSION', sides: 'CEILING CEILING', asksSides: true, needsSigns: false, wrong: {} });
    expect(pfAsked({ covers, open: null }, NOTHING_DECIDED, '2027-05')).toMatchObject({ cover: 'PF_AND_PENSION', sides: 'FULL_PAY CEILING', needsSigns: true });
    expect(pfAsked({ covers, open: null }, typed({ month: '2027-07' }), '2027-05')).toMatchObject({ cover: 'PF_ONLY', sides: 'CEILING CEILING' });
    // What was typed stays when the month changes.
    expect(pfAsked({ covers, open: null }, typed({ month: '2027-07', cover: 'OUT' }), '2027-05')).toMatchObject({ cover: 'OUT', asksSides: false });
  });

  it('chooses nothing where the server proposes nothing', () => {
    const asked = pfAsked({ covers: [pf({ month: '2026-10' })], open: open({ cover: null, asksBefore: true }) }, NOTHING_DECIDED, '2027-01');
    expect(asked).toMatchObject({ cover: '', wrong: { cover: 'Choose one of them.' } });
    expect(asked.asking?.asksBefore).toBe(true);
    expect(pfAsked({ covers: [], open: null }, NOTHING_DECIDED, '').wrong).toEqual({ month: 'Choose a month.', cover: 'Choose one of them.' });
  });

  it('sends both sides, also for somebody who is out', () => {
    expect(pfRequest('e1', { month: '2027-01', cover: 'PF_ONLY', sides: 'FULL_PAY FULL_PAY' }, ' ', 3)).toEqual({ path: '/payroll/employees/e1/pf', body: { month: '2027-01', cover: 'PF_ONLY', employeeOn: 'FULL_PAY', employerOn: 'FULL_PAY', reason: null, version: 3 } });
    expect(pfRequest('e1', { month: '2027-01', cover: 'OUT', sides: 'FULL_PAY FULL_PAY' }, ' Left ', 3).body).toMatchObject({ employeeOn: 'CEILING', employerOn: 'CEILING', reason: 'Left' });
  });
});

it('ESI that has ended by then starts as out', () => {
  const ended = { covers: [esi({ cover: 'UNTIL_PERIOD_END', until: '2027-03-31' })], open: null };
  expect([esiAsked(ended, NOTHING_DECIDED, '2027-05').cover, esiAsked(ended, typed({ month: '2027-03' }), '2027-05').cover]).toEqual(['OUT', 'UNTIL_PERIOD_END']);
  expect(esiRequest('e1', { month: '2027-01', cover: 'IN' }, '', 3)).toEqual({ path: '/payroll/employees/e1/esi', body: { month: '2027-01', cover: 'IN', reason: null, version: 3 } });
});

it('a proposal goes back as it was shown, and an answer can still say that it was not saved', () => {
  const person = { employeeId: 'e1', version: 3, pf: null, esi: { month: '2027-01', cover: 'UNTIL_PERIOD_END', until: '2027-03-31' } } as const;
  expect(acceptRequest([person])).toEqual({ path: '/payroll/covers/accept', body: { people: [person] } });
  expect([notAccepted({ saved: 1, left: [] }), notAccepted({ saved: 0, left: [{ employeeId: 'e1', text: 'Something else is proposed now.' }] })]).toEqual([null, 'Something else is proposed now.']);
});

describe('the facts', () => {
  const NONE: PayFacts = { disabilityFrom: null, notPaidFrom: null, notPaidReason: null, ptFreeReason: null };
  const saved: PayFacts = { disabilityFrom: '2026-02-01', notPaidFrom: '2026-10', notPaidReason: 'Paid by the partner', ptFreeReason: 'By the rule' };
  const body = (form: Partial<FactsForm>, of: PayFacts = NONE) => factsRequest('e1', { ...factsFormOf(of), ...form }, of, 3).body;

  it('are shown with their reasons, and without what an older server does not know', () => {
    expect(factRows(saved)).toEqual([['Disability', 'From 1 Feb 2026'], ['Not paid through payroll', 'From October 2026'], ['Free from professional tax', 'Yes']]);
    expect(factRows({ disabilityFrom: null, notPaidFrom: null, notPaidReason: null })).toEqual([['Disability', 'None'], ['Not paid through payroll', 'No']]);
    expect([factNotes(saved), factNotes(NONE)]).toEqual([['Reason: Paid by the partner', 'Why free from professional tax: By the rule'], []]);
  });

  it('go together, and being free only when it changes', () => {
    expect(body({})).toEqual({ disabilityFrom: null, notPaidFrom: null, notPaidReason: null, version: 3 });
    expect(body({ notPaidFrom: '2027-01', notPaidReason: ' Partner ', isFree: true, ptFreeReason: ' By the rule ' })).toEqual({ disabilityFrom: null, notPaidFrom: '2027-01', notPaidReason: 'Partner', ptFreeReason: 'By the rule', version: 3 });
    expect(body({}, saved)).toEqual({ disabilityFrom: '2026-02-01', notPaidFrom: '2026-10', notPaidReason: 'Paid by the partner', version: 3 });
    expect(body({ isFree: false }, saved)).toMatchObject({ ptFreeReason: null });
    // A reason of somebody who is paid again is not kept.
    expect(body({ notPaidFrom: factsFormOf(NONE).notPaidFrom }, saved)).toMatchObject({ notPaidFrom: null, notPaidReason: null });
    expect(body({ isFree: true, ptFreeReason: 'x' }, { disabilityFrom: null, notPaidFrom: null, notPaidReason: null })).not.toHaveProperty('ptFreeReason');
  });

  it('need their reasons, and keep a month of long ago to choose', () => {
    const form = factsFormOf(NONE);
    expect([factProblems(form), factProblems({ ...form, notPaidFrom: '2027-01', isFree: true })]).toEqual([{}, { notPaidReason: 'Write why this person is not paid through payroll.', ptFreeReason: 'Write why this person is free from it.' }]);
    expect([isPaidHere(form), isPaidHere(factsFormOf(saved))]).toEqual([true, false]);
    expect(notPaidOptions(['2027-01'], '2026-10').map(({ label }) => label)).toEqual(['No, payroll pays this person', 'From October 2026', 'From January 2027']);
    expect(notPaidOptions(['2027-01'], '2027-01')).toHaveLength(2);
  });
});
