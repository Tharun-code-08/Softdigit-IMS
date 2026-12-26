import type { Note } from '../month/month-notes';
import { amountOf, december, january, november, numberOf, personWith } from '../month/month.testing';
import type { MonthPerson } from '../month/person-month';
import { payMonth, type PayMonth } from '../month-pay';
import { entry } from '../pay-entries.testing';
import { parseDay } from '../pay-lines';
import { monthStart } from '../pay-months';
import { type CheckedPerson, type Finding, findingsOf, heldArrears, leftAfterReview, notConfirmed, notesFor, type Reader } from './findings';
import { NOT_IN_MONTHLY_RUN } from './other-runs';
import { basic, HOURLY, JANUARY, januaryWith, OLD_DECEMBER, slipOf } from './slips.testing';

const RECORD = '/hr/employees/asha';
const pageOf = (month: string, part: string) => `/hr/payroll/runs/${month}?part=${part}&open=asha`;
const ALL: Reader = { owner: true, facts: true, numbers: true, attendance: true };
const FULL_MONTH = slipOf(personWith([basic()]));

/** Asha with a payslip about which there is nothing to say, but for what is given. */
const checked = (more: Partial<CheckedPerson> = {}): CheckedPerson => ({
  id: 'asha', name: 'Asha Rao', joiningDate: parseDay('2024-03-04'), exitDate: null, problem: null, lines: FULL_MONTH, notes: [], openCovers: [], before: FULL_MONTH,
  holidays: 0, hasAccount: true, newAccounts: [], shared: [], neverCheckedIn: false, hold: null, ...more,
});
const shown = (findings: Finding[]) => findings.map(({ code, text, link }) => ({ code, text, link }));
const lookAt = (more: Partial<CheckedPerson>, month: PayMonth = november, reader = ALL) => shown(findingsOf(checked(more), month, reader).lookAt);
const mustFix = (more: Partial<CheckedPerson>, reader = ALL) => shown(findingsOf(checked(more), november, reader).mustFix);
const hashOf = (more: Partial<CheckedPerson>, month: PayMonth = november) => {
  const { lookAt: [finding, ...others] } = findingsOf(checked(more), month, ALL);
  expect(others).toEqual([]);
  return finding.hash;
};
const allDifferent = (hashes: string[]) => expect(new Set(hashes).size).toBe(hashes.length);
/** A payslip with nothing to compare it with. */
const slip = (month: PayMonth, ...of: Parameters<typeof personWith>): Partial<CheckedPerson> => ({ lines: slipOf(personWith(...of), month), before: null });

it('there is nothing about somebody who works and is paid as in the month before', () => {
  expect(findingsOf(checked(), november, ALL)).toEqual({ mustFix: [], lookAt: [] });
});

describe('what has to be put right', () => {
  const salary = `${RECORD}?tab=salary`;

  it('is why somebody has no payslip, and pay below zero', () => {
    const problem = { code: 'HOURS_MISSING', text: 'Paid per hour, and no hours are typed. Type 0 when there were none.', link: pageOf('2026-11', 'Inputs') } as const;
    const note: Note = { code: 'NEGATIVE_NET', text: '₹4,295 more is taken than there is pay. Change what is typed for this month.', link: pageOf('2026-11', 'Inputs'), onlyHr: false };
    expect(mustFix({ problem, lines: null })).toEqual([problem]);
    const { code, text, link } = note;
    expect(findingsOf(checked({ notes: [note] }), november, ALL)).toMatchObject({ mustFix: [{ code, text, link, employeeId: 'asha', name: 'Asha Rao' }], lookAt: [] });
    // Only the Owner and HR can move the professional tax.
    const canMove: Note = { ...note, text: `${text} Or take the professional tax in a later month.`, link: salary, others: { text, link } };
    expect(mustFix({ notes: [canMove] })).toEqual([{ code, text: canMove.text, link: salary }]);
    expect(mustFix({ notes: [canMove] }, { ...ALL, facts: false })).toEqual([{ code, text, link }]);
    // Nothing is compared with a payslip that is not there.
    expect(lookAt({ problem, lines: null })).toEqual([]);
  });

  it('is PF or ESI that can change in this month', () => {
    const point = (text: string) => [{ code: 'NOT_DECIDED', text, link: salary }];
    expect(mustFix({ openCovers: ['PF'] })).toEqual(point('PF can change in November 2026. Say on the tab Salary what holds.'));
    expect(mustFix({ openCovers: ['PF', 'ESI'] })).toEqual(point('PF and ESI can change in November 2026. Say on the tab Salary what holds.'));
  });

  it('does not tell others which of the two it is', () => {
    const others = { ...ALL, facts: false };
    const same = { code: 'NOT_DECIDED', text: 'Something about Asha Rao is not decided yet. The Owner and HR see what it is.', link: salary } as const;
    for (const openCovers of [['PF'], ['ESI'], ['PF', 'ESI']] as CheckedPerson['openCovers'][]) expect(mustFix({ openCovers }, others)).toEqual([same]);
    expect(mustFix({ openCovers: ['ESI'], problem: same, lines: null }, others)).toEqual([same]);
  });
});

describe('what somebody has to look at', () => {
  it('is a net pay that is more than a tenth away from the month before', () => {
    const text = '₹9,000 in place of ₹16,200 in December 2026. Damage ₹5,455, not in December 2026. PF ₹2,160, not in December 2026. PF ₹1,800, only in December 2026. And 2 more.';
    expect(lookAt({ before: OLD_DECEMBER, lines: JANUARY }, january)).toEqual([{ code: 'NET_CHANGED', text, link: pageOf('2027-01', 'Payslips') }]);
    expect(lookAt({ ...slip(january, [basic(19_800)]), before: FULL_MONTH }, january)).toEqual([]);
    expect(lookAt({ ...slip(january, [basic(19_801)]), before: FULL_MONTH }, january)).toMatchObject([{ text: '₹19,801 in place of ₹18,000 in December 2026. Basic pay ₹1,801 more.' }]);
  });

  it('is who joined, and who worked here before and was not paid', () => {
    const point = (text: string) => [{ code: 'JOINED', text, link: RECORD }];
    expect(lookAt({ joiningDate: parseDay('2026-11-18') })).toEqual(point('Joined on 18 November 2026.'));
    expect(lookAt({ before: 'MISSING' })).toEqual(point('Works here since 4 March 2024, and was not in the payroll of October 2026.'));
    expect(lookAt({ before: 'MISSING', joiningDate: null })).toEqual(point('Was not in the payroll of October 2026.'));
    expect([lookAt({ joiningDate: parseDay('2026-10-31') }), lookAt({ before: null })]).toEqual([[], []]);
  });

  it('is who leaves in the month', () => {
    const point = (text: string) => [{ code: 'LEFT', text: `${text} ${NOT_IN_MONTHLY_RUN}`, link: '/hr/payroll?leaver=asha' }];
    expect(lookAt({ exitDate: parseDay('2026-11-20') })).toEqual(point('Last working day: 20 November 2026.'));
    expect(lookAt({ exitDate: parseDay('2026-11-30') })).toEqual(point('Last working day: 30 November 2026.'));
    expect(lookAt({ exitDate: parseDay('2026-12-01') })).toEqual([]);
    // A leaver run is finished already.
    expect(lookAt({ exitDate: parseDay('2026-11-20'), hasLeaverRun: true })).toEqual([{ code: 'LEFT', text: 'Last working day: 20 November 2026.', link: `${RECORD}?tab=job` }]);
    // A leaver run has them, and an extra run is not where they are looked for.
    expect(lookAt({ exitDate: parseDay('2026-11-20'), isOtherRun: true })).toEqual([{ code: 'LEFT', text: 'Last working day: 20 November 2026.', link: `${RECORD}?tab=job` }]);
  });

  it('is who left before the month, when that was entered after a review', () => {
    const late = (day: string, days: number | null) => shown([leftAfterReview({ id: 'asha', name: 'Asha Rao' }, parseDay(day), { month: monthStart('2027-01'), days })]);
    const point = (text: string) => [{ code: 'LEFT', text: `${text} ${NOT_IN_MONTHLY_RUN}`, link: '/hr/payroll?leaver=asha' }];
    expect(late('2027-01-28', 31)).toEqual(point('Last working day: 28 January 2027, entered after the payroll of January 2027 was sent for review. That payslip counts 31 days.'));
    expect(late('2027-01-31', 1)).toEqual(point('Last working day: 31 January 2027, entered after the payroll of January 2027 was sent for review. That payslip counts 1 day.'));
    expect(late('2027-01-28', null)).toEqual(point('Last working day: 28 January 2027, entered after the payroll of January 2027 was sent for review.'));
  });

  it('is days without pay', () => {
    const until = (day: string, ...more: ReturnType<typeof entry>[]) => slip(november, [entry('basic', 18_000, '2026-01-01', { ends: [day, day] }), ...more]);
    expect(lookAt(until('2026-11-21'))).toEqual([{ code: 'PAY_GAP', text: 'No pay is set for 9 of 30 days.', link: `${RECORD}?tab=salary` }]);
    // Another part goes on.
    expect(lookAt(until('2026-11-21', entry('travel', 1_000, '2026-01-01')))).toEqual([]);
    // 8 days before the pay begins and 1 after it ends: other days, and the same number of them.
    const inside = slip(november, [entry('basic', 18_000, '2026-11-09', { ends: ['2026-11-29', '2026-11-29'] })]);
    expect(lookAt(inside)).toMatchObject([{ text: 'No pay is set for 9 of 30 days.' }]);
    allDifferent([hashOf(until('2026-11-21')), hashOf(inside)]);
  });

  it('is no account, and one that nobody has looked at', () => {
    const link = `${RECORD}?tab=bank`;
    expect(lookAt({ hasAccount: false })).toEqual([{ code: 'NO_BANK', text: 'No bank account and no UPI ID.', link }]);
    const validFrom = parseDay('2026-12-01');
    expect(lookAt({ newAccounts: [{ id: 'a', way: 'BANK', validFrom }, { id: 'b', way: 'UPI', validFrom }] })).toEqual([
      { code: 'NEW_BANK', text: 'A new bank account counts since 1 December 2026.', link }, { code: 'NEW_BANK', text: 'A new UPI ID counts since 1 December 2026.', link },
    ]);
  });

  it('is a number that somebody else has', () => {
    const others = [{ id: 'bala', name: 'Bala Kumar' }];
    const shared: CheckedPerson['shared'] = [
      { code: 'SAME_ID', what: 'PAN', with: others }, { code: 'SAME_ACCOUNT', what: 'bank account', with: others }, { code: 'SAME_PHONE', what: 'mobile number', with: others },
    ];
    expect(lookAt({ shared })).toEqual([
      { code: 'SAME_ACCOUNT', text: 'Has the same bank account as Bala Kumar.', link: `${RECORD}?tab=bank` },
      { code: 'SAME_PHONE', text: 'Has the same mobile number as Bala Kumar.', link: RECORD }, { code: 'SAME_ID', text: 'Has the same PAN as Bala Kumar.', link: RECORD },
    ]);
  });

  it('is extra time that few normal hours make dear', () => {
    const [EXTRA, INPUTS] = [numberOf('EXTRA_HOURS', 2), pageOf('2026-11', 'Inputs')];
    expect(lookAt(slip(november, [basic()], [numberOf('HOURS', 100), EXTRA]))).toEqual([
      { code: 'FEW_HOURS', text: 'Only 100 normal hours are typed, less than half of a full month, so the 2 extra hours cost ₹720.', link: INPUTS },
    ]);
    const isFew = (hours: number, inputs: MonthPerson['inputs'] = [], more: Partial<MonthPerson> = {}) =>
      lookAt(slip(november, [basic()], [numberOf('HOURS', hours), EXTRA, ...inputs], more)).some(({ code }) => code === 'FEW_HOURS');
    expect([isFew(103.99), isFew(104)]).toEqual([true, false]);
    // 13 of 30 days are paid: half would be 45.07 hours. 20 of 30 days: 69.33.
    const joined = { joiningDate: parseDay('2026-11-18') };
    expect([isFew(45, [], joined), isFew(46, [], joined)]).toEqual([true, false]);
    expect([isFew(69, [numberOf('UNPAID_DAYS', 10)]), isFew(70, [numberOf('UNPAID_DAYS', 10)])]).toEqual([true, false]);
    // Half of 1.5 days is exactly 5.2 hours.
    expect([isFew(5.19, [numberOf('UNPAID_DAYS', 28.5)]), isFew(5.2, [numberOf('UNPAID_DAYS', 28.5)])]).toEqual([true, false]);
  });

  it('is no matter without extra time, or for somebody paid by the hour', () => {
    expect(lookAt(slip(november, [basic()], [numberOf('HOURS', 50)]))).toEqual([]);
    expect(lookAt(slip(november, [entry('basic', 90, '2026-01-01', HOURLY)], [numberOf('HOURS', 50), numberOf('EXTRA_HOURS', 2)], HOURLY))).toEqual([]);
  });

  it('is pay for nothing but days off and holidays', () => {
    const february = payMonth(2027, 2);
    const isAsked = (month: PayMonth, unpaid: number, holidays = 0, joiningDate = '2024-03-04') =>
      lookAt({ ...slip(month, [basic(22_000)], [numberOf('UNPAID_DAYS', unpaid)], { joiningDate: parseDay(joiningDate) }), holidays }, month).length === 1;
    expect(lookAt(slip(november, [basic(22_000)], [numberOf('UNPAID_DAYS', 25)]))).toEqual([{
      code: 'ONLY_FREE_DAYS', text: '25 of 30 days are unpaid, so only days off and holidays are paid. Was this leave agreed? Absent without leave: type all 30 days.', link: pageOf('2026-11', 'Inputs'),
    }]);
    expect([isAsked(november, 25), isAsked(november, 24), isAsked(november, 30)]).toEqual([true, false, false]);
    expect([isAsked(december, 25, 1), isAsked(december, 24, 1), isAsked(december, 25)]).toEqual([true, false, false]);
    expect(isAsked(february, 24)).toBe(true);
    // 7 days here, and 6.
    expect([isAsked(november, 6, 0, '2026-11-24'), isAsked(november, 5, 0, '2026-11-25')]).toEqual([true, false]);
  });

  it('is free days of somebody paid by the hour who has not worked', () => {
    const typed = (hours: number, freeDays: number) => lookAt(slip(november, [entry('basic', 90, '2026-01-01', HOURLY)], [numberOf('HOURS', hours), numberOf('FREE_DAYS', freeDays)], HOURLY));
    expect(typed(0, 5)).toEqual([{ code: 'ONLY_FREE_DAYS', text: 'No hours are typed, so only 5 free days are paid.', link: pageOf('2026-11', 'Inputs') }]);
    expect(typed(0, 1)).toMatchObject([{ text: 'No hours are typed, so only 1 free day is paid.' }]);
    expect(typed(1, 5)).toEqual([]);
  });

  it('is somebody who has to check in by phone and never did, after a week here', () => {
    expect(lookAt({ neverCheckedIn: true })).toEqual([{ code: 'NEVER_CHECKED_IN', text: 'Has never checked in by phone.', link: `${RECORD}?tab=login` }]);
    const here = (from: string) => lookAt({ ...slip(november, [basic()], [], { joiningDate: parseDay(from) }), neverCheckedIn: true }).length;
    expect([here('2026-11-24'), here('2026-11-25')]).toEqual([1, 0]);
  });

  it('is a salary that will be held, and another hold needs another yes', () => {
    const hold = (id: string, month = '2026-11') => ({ hold: { id, month: monthStart(month), link: pageOf(month, 'Inputs') } });
    expect(lookAt(hold('h1'))).toEqual([{ code: 'HELD', text: 'The salary will be held: it is not paid until somebody releases it.', link: pageOf('2026-11', 'Inputs') }]);
    allDifferent([hashOf(hold('h1')), hashOf(hold('h2'))]);
    // That of a month that this run pays late.
    expect(lookAt(hold('h1', '2026-10'))).toEqual([{ code: 'HELD', text: 'The salary will be held with that of October 2026: nothing of it is paid until somebody releases it.', link: pageOf('2026-10', 'Inputs') }]);
    // Of a bonus alone, whose payslip has no pay of the month.
    expect(lookAt({ ...hold('h1'), lines: null, isOtherRun: true })).toEqual(lookAt(hold('h1')));
    // The same words for arrears that go on without the pay of the month.
    expect(shown([heldArrears({ id: 'asha', name: 'Asha Rao' }, hold('h1').hold, november)])).toEqual(lookAt(hold('h1')));
  });

  it('is what the calculation found, in the order of the page', () => {
    const note = (code: Note['code'], onlyHr = false) => ({ code, text: `About ${code}.`, link: RECORD, onlyHr });
    const notes = [note('OVER_HALF'), note('PT_OVER_LIMIT'), note('COVER_CHANGED'), note('COVER_CHANGED', true), note('PT_MOVED', true), note('NO_PAN', true), note('INCOME_TAX_LIKELY')];
    const codes = (reader: Reader) => lookAt({ notes, hasAccount: false }, november, reader).map(({ code }) => code);
    expect(codes(ALL)).toEqual(['NO_BANK', 'COVER_CHANGED', 'COVER_CHANGED', 'OVER_HALF', 'INCOME_TAX_LIKELY', 'NO_PAN', 'PT_MOVED', 'PT_OVER_LIMIT']);
    expect(codes({ ...ALL, facts: false })).toEqual(['NO_BANK', 'COVER_CHANGED', 'OVER_HALF', 'INCOME_TAX_LIKELY', 'PT_OVER_LIMIT']);
    expect(codes({ ...ALL, numbers: false })).toEqual(['COVER_CHANGED', 'COVER_CHANGED', 'OVER_HALF', 'INCOME_TAX_LIKELY', 'PT_MOVED', 'PT_OVER_LIMIT']);
  });

  it('is nothing about bank accounts, ID numbers and check-ins for whoever may not know it', () => {
    const others = [{ id: 'bala', name: 'Bala Kumar' }];
    const everything: Partial<CheckedPerson> = {
      hasAccount: false, newAccounts: [{ id: 'a', way: 'UPI', validFrom: parseDay('2026-12-01') }], neverCheckedIn: true,
      shared: [{ code: 'SAME_ACCOUNT', what: 'UPI ID', with: others }, { code: 'SAME_PHONE', what: 'mobile number', with: others }, { code: 'SAME_ID', what: 'PAN', with: others }],
    };
    const codes = (reader: Partial<Reader>) => lookAt(everything, november, { ...ALL, ...reader }).map(({ code }) => code);
    expect(codes({})).toEqual(['NO_BANK', 'NEW_BANK', 'SAME_ACCOUNT', 'SAME_PHONE', 'SAME_ID', 'NEVER_CHECKED_IN']);
    expect(codes({ numbers: false })).toEqual(['SAME_PHONE', 'NEVER_CHECKED_IN']);
    expect(codes({ attendance: false })).toEqual(['NO_BANK', 'NEW_BANK', 'SAME_ACCOUNT', 'SAME_PHONE', 'SAME_ID']);
  });
});

describe('a yes to a point', () => {
  const withPay = (lines: CheckedPerson['lines']) => ({ before: OLD_DECEMBER, lines });

  it('counts for exactly what was shown', () => {
    const { lookAt: points } = findingsOf(checked({ hasAccount: false, exitDate: parseDay('2026-11-20') }), november, ALL);
    expect(points.map(({ code }) => code)).toEqual(['LEFT', 'NO_BANK']);
    expect(notConfirmed(points, points)).toEqual([]);
    expect(notConfirmed(points, [{ hash: points[1].hash }])).toEqual([points[0]]);
    const { lookAt: later } = findingsOf(checked({ hasAccount: false, exitDate: parseDay('2026-11-21') }), november, ALL);
    expect(notConfirmed(later, points)).toEqual([later[0]]);
  });

  it('is asked for again when a number changes, also one that the text leaves out', () => {
    // 1,250 and 135, or 1,249 and 136: the same net pay, and both stand behind "And 2 more".
    const [one, other] = [januaryWith(1_250, 135), januaryWith(1_249, 136)].map((lines) => findingsOf(checked(withPay(lines)), january, ALL).lookAt[0]);
    expect(one.text).toBe(other.text);
    allDifferent([one.hash, other.hash, hashOf(withPay([...JANUARY, ...slipOf(personWith([basic()], [amountOf('EARNING', 500, 'bonus')]), january).slice(-1)]), january)]);
    const extra = (hours: number) => hashOf(slip(november, [basic()], [numberOf('HOURS', 100), numberOf('EXTRA_HOURS', hours)]));
    allDifferent([extra(2), extra(20)]);
    const free = (days: number) => hashOf(slip(november, [entry('basic', 90, '2026-01-01', HOURLY)], [numberOf('HOURS', 0), numberOf('FREE_DAYS', days)], HOURLY));
    allDifferent([free(4), free(5)]);
  });

  it('is for this account and these people, whatever they are called and in whatever order they come', () => {
    const account = (id: string) => hashOf({ newAccounts: [{ id, way: 'BANK', validFrom: parseDay('2026-12-01') }] });
    const same = (...ids: string[]) => hashOf({ shared: [{ code: 'SAME_ACCOUNT', what: 'bank account', with: ids.map((id) => ({ id, name: 'Bala Kumar' })) }] });
    allDifferent([account('a'), account('b')]);
    allDifferent([same('one'), same('two'), same('one', 'two')]);
    expect(same('one', 'two')).toBe(same('two', 'one'));
    allDifferent([hashOf({ hasAccount: false }), hashOf({ id: 'another', hasAccount: false })]);
  });
});

it('somebody without a payslip is named because the run leaves them out, and why is told to the Owner and HR alone', () => {
  const link = pageOf('2026-11', 'Inputs');
  const [why, others] = ['Left out of this run: Under inquiry. November 2026 comes with the next run.', 'Left out of this run. November 2026 comes with the next run.'];
  const notes: Note[] = [{ code: 'LEFT_OUT', text: why, link, onlyHr: false, others: { text: others, link } }];
  const told = (facts: boolean) => shown(notesFor({ id: 'asha', name: 'Asha Rao' }, notes, { ...ALL, facts }));
  expect([told(true), told(false)]).toEqual([[{ code: 'LEFT_OUT', text: why, link }], [{ code: 'LEFT_OUT', text: others, link }]]);
});
