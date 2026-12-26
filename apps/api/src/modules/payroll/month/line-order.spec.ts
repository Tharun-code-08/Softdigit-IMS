import type { PayslipLineKind } from '@prisma/client';
import { parseDay } from '../pay-lines';
import { inOrder, type StoredLine } from './line-order';
import type { LineDetail } from './month-lines';
import { deduction, earning } from './month.testing';

let made = 0;
const stored = (line: ReturnType<typeof earning>, more: Partial<StoredLine> = {}): StoredLine => {
  made += 1;
  // The later line has the smaller id, so the id alone would turn them round.
  return { ...line, id: String(1_000 - made), input: null, ...more };
};
const taken = (name: string, kind: PayslipLineKind, amount: number, detail: LineDetail | null = null, source: StoredLine['source'] = 'RULE') => stored(deduction(kind, amount, { name, detail }), { source });
const typedOn = (day: string) => ({ source: 'INPUT' as const, input: { reason: 'As told', enteredAt: parseDay(day) } });
const cut = (asked: string, left: string): LineDetail => ({ of: 'CUT', asked, left, percent: 50 });
const owed = (month: string, left = '0.00'): LineDetail => ({ of: 'OWED', month, open: '500.00', left });
/** The names, from the lines in the wrong order. */
const names = (...lines: StoredLine[]) => [...lines].reverse().sort(inOrder).map(({ name }) => name);

it('earnings come before deductions: the pay, what a rule adds, and what was typed, in the order of typing', () => {
  expect(names(
    stored(earning(100), { name: 'Basic pay', kind: 'BASIC', source: 'PAY' }), stored(earning(100), { name: 'Travel', kind: 'TRAVEL', source: 'PAY' }), stored(earning(100), { name: 'Extra time', kind: 'EXTRA_TIME' }),
    stored(earning(100), { name: 'Bonus', ...typedOn('2026-11-10') }), stored(earning(100), { name: 'Arrears', ...typedOn('2026-11-12') }), taken('PF', 'PF', 12),
  )).toEqual(['Basic pay', 'Travel', 'Extra time', 'Bonus', 'Arrears', 'PF']);
});

it('deductions stand in the order in which they got room', () => {
  expect(names(
    taken('PF', 'PF', 2_160), taken('PF of October 2026', 'PF_MISSED', 0, null, 'INPUT'), taken('ESI', 'ESI', 135), taken('Income tax', 'INCOME_TAX', 500, null, 'INPUT'), taken('Court order', 'COURT_ORDER', 2_000, null, 'INPUT'),
    taken('Loan of October', 'WELFARE_LOAN', 500, owed('2026-10'), 'OWED'), taken('Damage of November', 'DAMAGE', 500, owed('2026-11'), 'OWED'),
    taken('Union fee', 'UNION', 100, null, 'PAY'), stored(deduction('DAMAGE', 50, { name: 'Broken cup' }), typedOn('2026-11-10')), stored(deduction('DAMAGE', 60, { name: 'Broken plate' }), typedOn('2026-11-11')),
  )).toEqual(['PF', 'PF of October 2026', 'ESI', 'Income tax', 'Court order', 'Loan of October', 'Damage of November', 'Union fee', 'Broken cup', 'Broken plate']);
});

it('one that was cut comes after the whole ones, and before those that got nothing', () => {
  expect(names(
    stored(deduction('DAMAGE', 100, { name: 'Whole' }), typedOn('2026-11-09')), stored(deduction('DAMAGE', 6_605, { name: 'Cut', detail: cut('8000.00', '1395.00') }), typedOn('2026-11-10')),
    taken('Nothing left', 'UNION', 0, cut('100.00', '100.00'), 'PAY'),
  )).toEqual(['Whole', 'Cut', 'Nothing left']);
  expect(names(taken('Whole', 'WELFARE_LOAN', 500, owed('2026-10'), 'OWED'), taken('Cut', 'DAMAGE', 300, owed('2026-10', '200.00'), 'OWED'), taken('Nothing left', 'DAMAGE', 0, owed('2026-10', '500.00'), 'OWED'))).toEqual(['Whole', 'Cut', 'Nothing left']);
});

it('what settles earlier months stands after what belongs to the month itself, the oldest first', () => {
  const ofMonth = (line: StoredLine, month: string): StoredLine => ({ ...line, source: 'ARREARS', month: parseDay(`${month}-01`) });
  const advance = (givenOn: string, left = '0.00'): LineDetail => ({ of: 'ADVANCE', givenOn, open: '500.00', asked: '500.00', left });
  const overpaid = (month: string): LineDetail => ({ of: 'OVERPAID', month, open: '500.00', left: '0.00', found: true, parts: [] });
  expect(names(
    stored(earning(100), { name: 'Basic pay', kind: 'BASIC', source: 'PAY' }), stored(earning(100), { name: 'Bonus', ...typedOn('2026-11-10') }),
    ofMonth(stored(earning(100), { name: 'Arrears for October', kind: 'ARREARS' }), '2026-10'), ofMonth(stored(earning(100), { name: 'Arrears for November', kind: 'ARREARS' }), '2026-11'),
    taken('PF', 'PF', 2_160), ofMonth(taken('PF for October', 'PF', 240), '2026-10'), ofMonth(taken('PF for November', 'PF', 240), '2026-11'), taken('ESI', 'ESI', 135),
    taken('Advance of 3 October', 'ADVANCE', 500, advance('2026-10-03'), 'OWED'), taken('Advance of 5 November', 'ADVANCE', 100, advance('2026-11-05', '400.00'), 'OWED'),
    taken('Overpaid in September', 'OVERPAID', 500, overpaid('2026-09'), 'OWED'), taken('Damage of August', 'DAMAGE', 500, owed('2026-08'), 'OWED'), taken('Union fee', 'UNION', 100, null, 'PAY'),
  )).toEqual([
    'Basic pay', 'Bonus', 'Arrears for October', 'Arrears for November', 'PF', 'PF for October', 'PF for November', 'ESI', 'Advance of 3 October', 'Advance of 5 November', 'Overpaid in September', 'Damage of August', 'Union fee',
  ]);
});
