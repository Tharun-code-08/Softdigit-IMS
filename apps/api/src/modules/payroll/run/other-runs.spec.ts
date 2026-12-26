import { type PayrollRunStatus, Prisma } from '@prisma/client';
import { deduction } from '../month/month.testing';
import { parseDay } from '../pay-lines';
import { monthStart, monthText } from '../pay-months';
import {
  forAnotherLastDay, lastPays, leaveChanged, leavePaidBefore, type LeaverFacts, leftOwed, type MonthFacts, monthsOfOther, ownerOf, paidElsewhere, type Person, planForLastPay, takeInExtra, takesOf,
  whyNoExtraRun, whyNoLeaverRun, whyNotDelete, wrongLeaveNumber,
} from './other-runs';

const D = (amount: Prisma.Decimal.Value) => new Prisma.Decimal(amount);

describe('which months a run pays', () => {
  const month = (of: string, more: Partial<MonthFacts> = {}): MonthFacts => ({ month: monthStart(of), works: true, isHeld: false, goesWith: true, isMonthlyFinished: false, ...more });
  const paid = (type: 'LEAVER' | 'EXTRA', ...months: MonthFacts[]) => { const { old, notPaid } = monthsOfOther(type, months); return { old: old.map(monthText), notPaid: notPaid.map(monthText) }; };
  const months = [month('2026-12'), month('2026-10', { isHeld: true, isMonthlyFinished: true }), month('2026-11', { isMonthlyFinished: true })];

  it('a leaver run every open one, the oldest first; an extra run only those whose monthly run is finished', () => {
    expect(paid('LEAVER', ...months)).toEqual({ old: ['2026-10'], notPaid: ['2026-11', '2026-12'] });
    expect(paid('EXTRA', ...months)).toEqual({ old: ['2026-10'], notPaid: ['2026-11'] });
  });

  it('none in which the person does not work here, and nothing of a month that belongs to other runs', () => {
    expect(paid('LEAVER', month('2026-11', { works: false }), month('2026-12', { isHeld: true, goesWith: false }))).toEqual({ old: [], notPaid: [] });
  });
});

describe('what an extra run takes', () => {
  const taken = (...lines: Parameters<typeof deduction>[]) => takeInExtra(lines.map((line) => deduction(...line))).map(({ kind, amount, detail }) => [kind, amount.toNumber(), detail]);

  it('is PF, ESI, a typed tax and a court order; every other deduction waits whole', () => {
    expect(taken(['UNION', 100], ['ESI', 135], ['COURT_ORDER', 2_000], ['PF', 2_160], ['INCOME_TAX', 500], ['PROFESSIONAL_TAX', 1_250])).toEqual([
      ['PF', 2_160, null], ['ESI', 135, null], ['INCOME_TAX', 500, null], ['COURT_ORDER', 2_000, null], ['UNION', 0, { of: 'CUT', asked: '100.00', left: '100.00', percent: null }],
    ]);
  });

  it('is nothing of what is owed already: its row waits, and is not made again', () => {
    expect(taken(['DAMAGE', 2_000, { source: 'OWED', owedId: 'october', detail: { of: 'OWED', month: '2026-10', open: '2000.00', left: '2000.00' } }], ['PF', 2_160])).toEqual([['PF', 2_160, null]]);
  });

  it('is also the welfare fund of a December that no other run pays', () => {
    expect(taken(['WELFARE_FUND', 20])).toEqual([['WELFARE_FUND', 20, null]]);
  });
});

it('in a last pay an advance waits neither for its first month nor for a skipped one', () => {
  const plan = { firstCut: monthStart('2027-02'), skipped: [monthStart('2026-12')], monthlyCut: 4_000 };
  expect(planForLastPay(plan, monthStart('2026-12'))).toEqual({ firstCut: monthStart('2026-12'), skipped: [], monthlyCut: 4_000 });
});

describe('what can be typed', () => {
  it('for a last pay is the unused leave once, notice pay, gratuity and amounts', () => {
    const amounts = ['EARNING', 'ARREARS_BY_HAND', 'INCOME_TAX', 'COURT_ORDER'];
    expect(takesOf('EXTRA', { isLeavePaid: false })).toEqual(amounts);
    expect(takesOf('LEAVER', { isLeavePaid: false })).toEqual(['LEAVE_DAYS', 'DAYS_WORKED', 'PAY_BEFORE', 'EARLIER_DAYS', 'EARLIER_PAY', 'NOTICE_PAY', 'GRATUITY', ...amounts]);
    expect(takesOf('LEAVER', { isLeavePaid: true })).toEqual(['NOTICE_PAY', 'GRATUITY', ...amounts]);
  });

  it('as days has its limits', () => {
    const wrong = (kind: 'LEAVE_DAYS' | 'DAYS_WORKED' | 'EARLIER_DAYS', number: number, left: number | null = null) => wrongLeaveNumber(kind, D(number), { most: 91, left: left === null ? null : D(left) });
    expect([0, 0.5, 77, 77.25, 91, 91.5].map((days) => wrong('DAYS_WORKED', days) === null)).toEqual([true, true, true, false, true, false]);
    expect(wrong('DAYS_WORKED', 92)).toBe('Type 0 to 91 days, whole or half.');
    expect([0, 0.5, 31, 31.5].map((days) => wrong('EARLIER_DAYS', days) === null)).toEqual([false, true, true, false]);
    expect(wrong('EARLIER_DAYS', 0)).toBe('Type 0.5 to 31 days, whole or half.');
    expect([0, 4.17, 365].map((days) => wrong('LEAVE_DAYS', days))).toEqual([null, null, null]);
    expect(wrong('LEAVE_DAYS', 366)).toBe('Type 0 to 365 days.');
    expect([wrong('LEAVE_DAYS', 5, 5), wrong('LEAVE_DAYS', 5.5, 5), wrong('LEAVE_DAYS', 2, 1)]).toEqual([null, 'At most 5 days of earned leave are left.', 'At most 1 day of earned leave is left.']);
  });
});

describe('starting a run', () => {
  const [firstMonth, today] = [monthStart('2027-01'), parseDay('2027-03-10')];
  const leaver = (lastDay: string | null) => { const refusal = whyNoLeaverRun({ name: 'Asha Rao', lastDay: lastDay ? parseDay(lastDay) : null }, firstMonth, today); return refusal && [refusal.status, refusal.code, refusal.text]; };

  it('for a last pay needs a last day in the new payroll, and not before its month', () => {
    expect(leaver(null)).toEqual([409, 'NO_LAST_DAY', 'Asha Rao has no last working day. Enter it on the tab Job history first.']);
    expect(leaver('2026-12-31')).toEqual([409, 'BEFORE_START', 'Asha Rao left before the new payroll began in January 2027. Pay the rest outside of it.']);
    expect(leaver('2027-06-30')).toEqual([409, 'TOO_EARLY', 'The last working day is 30 June 2027. Make this run in June 2027.']);
    expect([leaver('2027-01-01'), leaver('2027-03-31')]).toEqual([null, null]);
  });

  it('beside the monthly one is for a month from the first one to this one', () => {
    const month = (of: string, on = today) => whyNoExtraRun(monthStart(of), firstMonth, on)?.text ?? null;
    expect([month('2027-01'), month('2027-03')]).toEqual([null, null]);
    expect([month('2026-12'), month('2027-04')]).toEqual(Array(2).fill('Choose a month from January 2027 to March 2027.'));
    expect(month('2027-02', parseDay('2027-01-20'))).toBe('Choose January 2027.');
    expect(month('2027-01', parseDay('2026-12-26'))).toBe('The new payroll begins in January 2027. There is no extra run before that.');
  });

  const person = (more: Partial<Person> = {}): Person => ({ id: 'asha', name: 'Asha Rao', isHidden: false, isWithOwner: false, ...more });
  const [hidden, shownAgain] = [person({ isHidden: true }), person({ isWithOwner: true })];
  const whose = (type: 'LEAVER' | 'EXTRA', people: Person[], isOwner: boolean, asked = false) => { const answer = ownerOf(type, people, { isOwner, asked, month: monthStart('2027-01') }); return 'code' in answer ? answer.code : (answer as { ownerOnly: boolean }).ownerOnly; };

  it('a last pay that rests on a month of the Owner is the Owner\'s', () => {
    expect([whose('LEAVER', [person()], true), whose('LEAVER', [person()], false)]).toEqual([false, false]);
    expect([whose('LEAVER', [hidden], true), whose('LEAVER', [hidden], false)]).toEqual([true, 'PAY_HIDDEN']);
    expect([whose('LEAVER', [shownAgain], true), whose('LEAVER', [shownAgain], false)]).toEqual([true, 'OWNER_ONLY']);
  });

  it('an extra run has either people whose pay is hidden or the others', () => {
    expect([whose('EXTRA', [person()], false), whose('EXTRA', [person()], false, true), whose('EXTRA', [hidden], false)]).toEqual([false, 'OWNER_ONLY', 'PAY_HIDDEN']);
    expect([whose('EXTRA', [hidden, person()], true), whose('EXTRA', [hidden, person()], true, true), whose('EXTRA', [hidden], true)]).toEqual(['MIXED_PAY', 'MIXED_PAY', 'MIXED_PAY']);
    expect(whose('EXTRA', [hidden, shownAgain], true, true)).toBe(true);
  });

  it('an extra run for a month that the Owner has is the Owner\'s, or there is none', () => {
    expect([whose('EXTRA', [person(), shownAgain], false), whose('EXTRA', [shownAgain], true), whose('EXTRA', [shownAgain], true, true)]).toEqual(['NOT_IN_RUN', 'NOT_IN_RUN', true]);
    const said = (isOwner: boolean) => (ownerOf('EXTRA', [shownAgain], { isOwner, asked: false, month: monthStart('2027-01') }) as { text: string }).text;
    expect([said(false), said(true)]).toEqual(['The Owner has January 2027 of Asha Rao.', 'The Owner has January 2027 of Asha Rao. Make this run for people whose pay is hidden.']);
  });
});

describe('another last working day', () => {
  const run = (id: string, status: PayrollRunStatus, ownerOnly = false) => ({ id, status, ownerOnly });
  const after = (runs: ReturnType<typeof run>[], seesOwners = true) => { const answer = forAnotherLastDay({ name: 'Asha Rao' }, runs, seesOwners); return 'drafts' in answer ? answer.drafts : answer.text; };

  it('deletes the drafts, and leaves what is paid', () => {
    expect([after([]), after([run('a', 'PAID'), run('b', 'DRAFT')])]).toEqual([[], ['b']]);
  });

  it('is stopped by a run in review or approved, also beside a draft', () => {
    expect(after([run('a', 'DRAFT'), run('b', 'APPROVED')])).toBe('The leaver run of Asha Rao is approved. Send it back to draft first.');
    expect(after([run('b', 'REVIEW')])).toBe('The leaver run of Asha Rao is in review. Send it back to draft first.');
  });

  it('tells others nothing of a run of the Owner', () => {
    expect(after([run('b', 'APPROVED', true)], false)).toBe('The last working day cannot change at the moment. Ask the Owner.');
    expect(after([run('b', 'APPROVED', true)])).toContain('leaver run of Asha Rao');
  });
});

it('only the draft of such a run can be deleted', () => {
  const answers = [whyNotDelete({ type: 'MONTHLY', status: 'DRAFT' }), whyNotDelete({ type: 'LEAVER', status: 'REVIEW' }), whyNotDelete({ type: 'EXTRA', status: 'DRAFT' })];
  expect(answers.map((answer) => answer?.code ?? null)).toEqual(['MONTHLY_STAYS', 'RUN_NOT_DRAFT', null]);
});

it('says what is left open, and what was paid already', () => {
  const [month, reviewedOn] = [monthStart('2027-01'), parseDay('2027-01-12')];
  expect(leftOwed('the advance', D('2870.45')).text).toBe('₹2,870.45 of the advance is left. It is not taken from this pay: collect it, and record it on the page Advances.');
  expect(paidElsewhere({ id: 'x', type: 'EXTRA', ownerOnly: false, month, reviewedOn })).toEqual({ code: 'PAID_ELSEWHERE', text: 'Is also in the extra run of January 2027 that was sent for review on 12 January 2027.', link: '/hr/payroll/runs/x' });
  // A month in the address is the run of HR.
  expect([false, true].map((ownerOnly) => paidElsewhere({ id: 'm', type: 'MONTHLY', ownerOnly, month, reviewedOn }).link)).toEqual(['/hr/payroll/runs/2027-01', '/hr/payroll/runs/m']);
  expect([5, 1].map((days) => leavePaidBefore({ id: 'l', month: monthStart('2026-12'), days: D(days) }).text)).toEqual([
    '5 days of leave were already paid with the leaver run of December 2026.', '1 day of leave was already paid with the leaver run of December 2026.',
  ]);
  expect(leaveChanged(D(3), D(5)).text).toBe('Only 3 days of earned leave are left now, and this run pays 5. Send it back and put the days right.');
});

describe('whose last pay is named', () => {
  const leaver = (id: string, lastDay: string, more: Partial<LeaverFacts> = {}): LeaverFacts => ({ id, name: id, lastDay: parseDay(lastDay), due: parseDay(lastDay), isPaidHere: true, hasOpenMonth: true, hasLeaverRun: false, ...more });
  const since = (firstMonth: string, ...people: LeaverFacts[]) => lastPays(people, monthStart(firstMonth), parseDay('2027-03-10')).map(({ id, payOpen }) => `${id} ${payOpen}`);
  const named = (...people: LeaverFacts[]) => since('2026-02', ...people);

  it('everybody with an open month, and who had no leaver run yet, the one that is due first at the top', () => {
    expect(named(leaver('Bala', '2027-03-10', { hasOpenMonth: false }), leaver('Asha', '2027-03-01'), leaver('Chitra', '2027-02-01', { hasOpenMonth: false, hasLeaverRun: true }))).toEqual(['Asha true', 'Bala false']);
  });

  it('nobody before the last day, from before the new payroll, after 12 months, or who is not paid here', () => {
    expect(since('2027-01', leaver('a', '2026-12-31'), leaver('b', '2027-01-01'))).toEqual(['b true']);
    expect(named(leaver('a', '2027-03-11'), leaver('c', '2026-02-28'), leaver('d', '2027-03-01', { isPaidHere: false }), leaver('e', '2026-03-01'))).toEqual(['e true']);
  });
});
