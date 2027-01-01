import { expect, it } from 'vitest';
import { putBack, withoutLine } from './lines';

const lines = [{ key: 'a' }, { key: 'b' }, { key: 'c' }];
const keys = (list: { key: string }[]) => list.map(({ key }) => key).join('');

it('a line that was taken out comes back to its place', () => {
  const left = withoutLine(lines, 'b');
  expect([keys(left), keys(putBack(left, lines[1], 1))]).toEqual(['ac', 'abc']);
});

it('it comes back after other changes, and never twice', () => {
  expect(keys(putBack([{ key: 'x' }], lines[2], 2))).toBe('xc');
  expect(keys(putBack([], lines[0], 2))).toBe('a');
  expect(keys(putBack(lines, lines[1], 0))).toBe('abc');
});
