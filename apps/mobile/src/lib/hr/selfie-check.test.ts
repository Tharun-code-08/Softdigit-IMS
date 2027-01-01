import { expect, it } from 'vitest';
import { asha, at, day, placedRow, punch, ravi } from './attendance-fixtures';
import { inShow, selfiesOf, selfieTime, whoSees, type Show } from './selfie-check';

const rows = [
  placedRow(asha, day()),
  placedRow(ravi, day({ punches: [punch({ id: 'p3', photo: 'NONE' }), punch({ id: 'p4', photo: 'WAITING', state: 'REFUSED' }), punch({ id: 'p5', kind: 'OUT', time: at('18:10'), state: 'TO_CHECK' })] })),
];

it('has every check-in that has a photo, or will have one', () => {
  expect(selfiesOf(rows).map(({ row, punch: { id } }) => [row.name, id])).toEqual([['Asha Rao', 'p1'], ['Asha Rao', 'p2'], ['Ravi', 'p4'], ['Ravi', 'p5']]);
});

it('shows check-ins, check-outs, or what HR has to look at', () => {
  const shown = (show: Show) => selfiesOf(rows).filter((selfie) => inShow(selfie, show)).map(({ punch: { id } }) => id);
  expect([shown('in'), shown('out'), shown('look')]).toEqual([['p1', 'p4'], ['p2', 'p5'], ['p4', 'p5']]);
});

it('says when it was', () => expect(selfiesOf(rows).map(selfieTime)).toEqual(['In 08:58', 'Out 18:04', 'In 08:58', 'Out 18:10']));

it('says who sees them, and about faces only what is known', () => {
  expect(whoSees(false)[1]).toBe('A person looks at them. The system does not recognise faces. Each selfie is deleted 6 months after it was taken.');
  expect(whoSees(true)[1]).toMatch(/^The photo of a check-in is compared/);
  expect(whoSees(undefined)[1]).toBe('Each selfie is deleted 6 months after it was taken.');
});
