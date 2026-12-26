import { Prisma } from '@prisma/client';
import { entry } from '../pay-entries.testing';
import { parseDay } from '../pay-lines';
import { monthStart } from '../pay-months';
import { asTyped, inFullOf, limitOf, owedLines, payOf, takeDeductions } from './deductions';
import { typedLines, type MonthLine } from './month-lines';
import { amountOf, deduction, earning, november, PARTS, personWith } from './month.testing';

type Asked = { pay: MonthLine[]; inFull: number[]; ifRoom: (number | MonthLine)[] };
/** Each of the others as "5455.00", or "5455.00, 545.00 left", and the net pay last. */
function outcome({ pay, inFull, ifRoom }: Asked) {
  const taken = takeDeductions(limitOf(payOf(pay), 50), 50, inFull.map((amount) => deduction('PF', amount)), ifRoom.map((one) => (typeof one === 'number' ? deduction('DAMAGE', one) : one)));
  const net = [...pay, ...taken].reduce((sum, { type, amount }) => (type === 'EARNING' ? sum.plus(amount) : sum.minus(amount)), new Prisma.Decimal(0));
  expect(taken.slice(0, inFull.length).map(({ amount }) => amount.toNumber())).toEqual(inFull);
  return [...taken.slice(inFull.length).map(({ amount, detail }) => `${amount.toFixed(2)}${detail && 'left' in detail ? `, ${detail.left} left` : ''}`), net.toFixed(2)];
}
const pay = (amount: number | string) => [earning(amount)];
const owed = (month: string, open: number, id = `owed ${month}`, componentId = 'damage') => ({ id, month: monthStart(month), componentId, open: new Prisma.Decimal(open) });

describe('what fits into half of the pay', () => {
  it('is taken in this order, and the rest is left over', () => {
    expect(outcome({ pay: pay(18_000), inFull: [2_160, 135, 1_250], ifRoom: [6_000, 2_000] })).toEqual(['5455.00, 545.00 left', '0.00, 2000.00 left', '9000.00']);
  });

  it('is what an earlier month left over first', () => {
    expect(outcome({ pay: pay(18_000), inFull: [2_295], ifRoom: [8_000] })).toEqual(['6705.00, 1295.00 left', '9000.00']);
    const [left] = owedLines([owed('2026-11', 1_295)], PARTS);
    expect(outcome({ pay: pay(18_000), inFull: [2_295], ifRoom: [left, 100, 6_000] })).toEqual(['1295.00, 0.00 left', '100.00', '5310.00, 690.00 left', '9000.00']);
  });

  it('does not count what never counts: a leave pay-out or a refunded bill', () => {
    expect(outcome({ pay: [earning('6387.10'), earning('3506.49', 'NEVER')], inFull: [766, 48, 1_250], ifRoom: ['2129.03'].map((asked) => deduction('DAMAGE', asked)) })).toEqual(['1129.55, 999.48 left', '6700.04']);
    expect(outcome({ pay: [earning(18_000), earning(5_000, 'NEVER')], inFull: [2_295], ifRoom: [10_000] })).toEqual(['6705.00, 3295.00 left', '14000.00']);
  });

  it('is nothing when what is taken in full is more, also when that is more than the pay', () => {
    expect(outcome({ pay: pay(18_000), inFull: [2_295, 8_000], ifRoom: [100] })).toEqual(['0.00, 100.00 left', '7705.00']);
    expect(outcome({ pay: pay(18_000), inFull: [2_295, 20_000], ifRoom: [] })).toEqual(['-4295.00']);
  });

  it('is half of all pay that counts, cut down to the paisa', () => {
    expect(payOf([earning('13066.67'), earning('7466.68', 'ALLOWANCE'), earning(500, 'NEVER')]).toFixed(2)).toBe('20533.35');
    expect(limitOf(new Prisma.Decimal('20533.35'), 50).toFixed(2)).toBe('10266.67');
  });
});

it('a deduction says how much of it did not fit, and one that fits says nothing', () => {
  const taken = takeDeductions(new Prisma.Decimal(1_000), 40, [], [deduction('UNION', 100), deduction('DAMAGE', 1_500), ...owedLines([owed('2026-10', 300)], PARTS)]);
  expect(taken.map(({ detail }) => detail)).toEqual([null, { of: 'CUT', asked: '1500.00', left: '600.00', percent: 40 }, { of: 'OWED', month: '2026-10', open: '300.00', left: '300.00' }]);
});

it('PF, PF of an earlier month, ESI, income tax and court orders are taken in full, in this order', () => {
  const kinds = ['DAMAGE', 'COURT_ORDER', 'INCOME_TAX', 'UNION', 'ESI', 'PF_MISSED', 'PF'] as const;
  expect(inFullOf(kinds.map((kind) => deduction(kind, 1))).map(({ kind }) => kind)).toEqual(['PF', 'PF_MISSED', 'ESI', 'INCOME_TAX', 'COURT_ORDER']);
});

it('what is owed is a line of its part, from the oldest month on, and two of one month always in the same order', () => {
  const rows = [owed('2026-11', 50, 'a'), owed('2026-10', 20, 'c', 'union'), owed('2026-10', 30, 'b')];
  for (const some of [rows, [...rows].reverse()]) expect(owedLines(some, PARTS).map(({ owedId }) => owedId)).toEqual(['b', 'c', 'a']);
  expect(owedLines(rows, PARTS)[1]).toEqual({
    kind: 'UNION', source: 'OWED', componentId: 'union', inputId: null, owedId: 'c', name: 'Union fee', type: 'DEDUCTION', wageGroup: null, countsForPt: null, taxable: null, amount: new Prisma.Decimal(20),
    detail: { of: 'OWED', month: '2026-10', open: '20.00', left: '20.00' },
  });
});

describe('deductions of the pay and typed ones', () => {
  const november10 = parseDay('2026-11-10');
  const damage = { ...amountOf('DEDUCTION', 8_000, 'damage'), enteredAt: november10 };
  /** The names, for pay with these union fees and a damage that was typed on 10 November. */
  const order = (...fees: ReturnType<typeof entry>[]) => {
    const person = personWith(fees, [damage]);
    const [typed] = typedLines([damage], PARTS);
    return asTyped([deduction('UNION', 100, { source: 'PAY', componentId: 'union', name: 'Union fee' }), typed], person, { first: november.start, last: november.end }).map(({ name }) => name);
  };

  it('are taken as somebody typed them', () => {
    expect(order(entry('union', 100, '2026-11-01', { on: '2026-11-20' }))).toEqual(['Damage', 'Union fee']);
    expect(order(entry('union', 100, '2026-11-01', { on: '2026-11-05' }))).toEqual(['Union fee', 'Damage']);
  });

  it('with the day on which the amount was typed that is taken', () => {
    expect(order(entry('union', 100, '2026-01-01'), entry('union', 150, '2026-11-16', { on: '2026-11-20' }))).toEqual(['Damage', 'Union fee']);
    expect(order(entry('union', 100, '2026-01-01'), entry('union', 150, '2026-12-01', { on: '2026-11-20' }))).toEqual(['Union fee', 'Damage']);
  });

  it('typed in one moment always in the same order', () => {
    const [a, b] = [{ ...damage, id: 'a' }, { ...damage, id: 'b' }];
    for (const inputs of [[a, b], [b, a]]) {
      const lines = inputs.flatMap((input) => typedLines([input], PARTS));
      expect(asTyped(lines, personWith([], inputs), { first: november.start, last: november.end }).map(({ inputId }) => inputId)).toEqual(['a', 'b']);
    }
  });
});
