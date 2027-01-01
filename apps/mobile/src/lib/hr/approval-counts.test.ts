import { expect, it } from 'vitest';
import { waitingWords } from './approval-counts';

it('says how many wait', () => {
  expect(waitingWords(0)).toBe('Nothing is waiting');
  expect(waitingWords(1)).toBe('1 waiting');
  expect(waitingWords(12)).toBe('12 waiting');
});
