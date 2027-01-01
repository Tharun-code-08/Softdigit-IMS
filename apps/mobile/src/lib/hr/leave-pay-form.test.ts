import { describe, expect, it } from 'vitest';
import type { LeaveKind, UnusedLeave } from './input-types';
import { askedKinds, leaveFacts, leaveForm, leaveHelp, leaveLabel, leavePlan, typedFor, type LeaveForm } from './leave-pay-form';
import { typedInput } from './run-fixtures';
import type { Stored } from './save-in-turn';

const LEAVE: UnusedLeave = { left: null, months: { from: '2026-09', to: '2026-11' }, before: { from: '2026-09', to: '2026-10' } };
const about = { employeeId: 'e1', month: '2026-12', runId: 'l1' };
const plan = (typed: Partial<LeaveForm>, { leave = LEAVE, stored = {} }: { leave?: UnusedLeave; stored?: Stored<LeaveKind> } = {}) => leavePlan({ ...leaveForm(stored, leave), ...typed }, { ...about, leave });

describe('the unused leave of a last pay', () => {
  it('asks for more only once days are left, and for the last month with work when none was worked since', () => {
    const asked = (days: string, worked: string, before = LEAVE.before) => askedKinds({ days, worked }, { before });
    expect([asked('', ''), asked('0', '77'), asked('5', ''), asked('5', '77', null), asked('5', '0'), asked('5', '0.0')]).toEqual([
      ['LEAVE_DAYS'], ['LEAVE_DAYS'], ['LEAVE_DAYS', 'DAYS_WORKED', 'PAY_BEFORE'], ['LEAVE_DAYS', 'DAYS_WORKED'], ['LEAVE_DAYS', 'DAYS_WORKED', 'EARLIER_DAYS', 'EARLIER_PAY'], ['LEAVE_DAYS', 'DAYS_WORKED', 'EARLIER_DAYS', 'EARLIER_PAY'],
    ]);
  });

  it('sends each number for this run alone, days as a number and pay as an amount', () => {
    const { changed, problems, requestOf } = plan({ LEAVE_DAYS: '5', DAYS_WORKED: '77', PAY_BEFORE: '36000', reason: ' Register ' });
    expect([changed, problems]).toEqual([['LEAVE_DAYS', 'DAYS_WORKED', 'PAY_BEFORE'], {}]);
    const common = { ...about, replaces: null, reason: 'Register', key: 'k' };
    expect(changed.map((kind) => requestOf(kind, () => 'k').body)).toEqual([{ ...common, kind: 'LEAVE_DAYS', number: '5' }, { ...common, kind: 'DAYS_WORKED', number: '77' }, { ...common, kind: 'PAY_BEFORE', amount: '36000' }]);
  });

  it('proposes the days of the leave here, which are sent although nobody typed them, and takes no more', () => {
    const leave = { ...LEAVE, left: '5' };
    expect([leaveForm({}, leave).LEAVE_DAYS, leaveForm({ LEAVE_DAYS: typedInput('d', 'LEAVE_DAYS', { number: '0' }) }, leave).LEAVE_DAYS]).toEqual(['5', '0']);
    expect(plan({}, { leave }).changed).toContain('LEAVE_DAYS');
    expect([plan({ LEAVE_DAYS: '5.5', reason: 'x' }, { leave }).problems.LEAVE_DAYS, plan({ LEAVE_DAYS: '0', reason: 'None left' }, { leave })]).toMatchObject(['At most 5 days of earned leave are left.', { asked: ['LEAVE_DAYS'], changed: ['LEAVE_DAYS'], problems: {} }]);
  });

  it('sends only what is another one than the stored one, in the place of that', () => {
    const stored = { LEAVE_DAYS: typedInput('d', 'LEAVE_DAYS', { number: '5' }), DAYS_WORKED: typedInput('w', 'DAYS_WORKED', { number: '77' }) };
    const { changed, requestOf } = plan({ LEAVE_DAYS: '5.0', DAYS_WORKED: '70', PAY_BEFORE: '0', reason: 'x' }, { stored });
    expect([changed, requestOf('DAYS_WORKED', () => 'k').body]).toEqual([['DAYS_WORKED', 'PAY_BEFORE'], { ...about, kind: 'DAYS_WORKED', number: '70', replaces: 'w', reason: 'x', key: 'k' }]);
    expect(plan({}, { stored, leave: { ...LEAVE, before: null } })).toMatchObject({ changed: [], problems: {} });
  });

  it('says what is wrong with each', () => {
    expect([plan({}).problems, plan({ LEAVE_DAYS: '5', DAYS_WORKED: 'x', PAY_BEFORE: '' }).problems]).toEqual([
      { LEAVE_DAYS: 'Type how many days are left. 0 when none are.', reason: 'Write why.' },
      { DAYS_WORKED: 'Type a number of days, such as 25 or 25.5.', PAY_BEFORE: 'Type an amount, such as 18000. Type 0 when there was no pay.', reason: 'Write why.' },
    ]);
    // Without pay before the new payroll 0 is an answer, and without a day in the last month with work it is none.
    expect([plan({ LEAVE_DAYS: '5', DAYS_WORKED: '77', PAY_BEFORE: '0', reason: 'x' }).problems, plan({ LEAVE_DAYS: '5', DAYS_WORKED: '0', EARLIER_DAYS: '0', EARLIER_PAY: '0', reason: 'x' }).problems]).toEqual([
      {}, { EARLIER_DAYS: 'Type a number of days, such as 25 or 25.5.', EARLIER_PAY: 'Type an amount above 0, such as 5000 or 5000.50.' },
    ]);
  });

  it('names the months that each number is about', () => {
    expect([leaveLabel('DAYS_WORKED', LEAVE), leaveLabel('PAY_BEFORE', LEAVE), leaveLabel('EARLIER_PAY', LEAVE)]).toEqual(['Days worked, September to November 2026', 'Pay of September to October 2026', 'Pay of the last month with work']);
    expect([leaveHelp('LEAVE_DAYS', 'Asha Rao', { left: '5' }), leaveHelp('LEAVE_DAYS', 'Asha Rao', LEAVE)]).toEqual(['By the leave of Asha Rao here 5 are left on the last working day.', 'Type 0 when none are left.']);
  });
});

it('the card of a last pay shows what is typed, and what is still asked', () => {
  const inputs = [typedInput('d', 'LEAVE_DAYS', { number: '5' }), typedInput('p', 'PAY_BEFORE', { amount: '36000.00' })];
  expect(leaveFacts(inputs, LEAVE).map(({ value }) => value)).toEqual(['5', 'Not typed yet', '₹36,000']);
  expect([leaveFacts([], LEAVE), leaveFacts([], { ...LEAVE, isAsked: false })].map(([first]) => first.value)).toEqual(['Not typed yet', 'Asked in an earlier leaver run']);
  const typed = { employeeId: 'e1', takes: [], inputs, leave: LEAVE };
  expect([typedFor([typed], 'e1'), typedFor([typed], 'e2'), typedFor(undefined, 'e1')]).toEqual([typed, undefined, undefined]);
});
