import { expect, it } from 'vitest';
import { requestKeyFor } from './request-key';

let made = 0;
const newKey = () => `k${(made += 1)}`;

it('keeps the key while the payload is unchanged, and makes a new one once it changes', () => {
  const first = requestKeyFor(null, { days: 1 }, newKey);
  expect(requestKeyFor(first, { days: 1 }, newKey).key).toBe(first.key);
  expect(requestKeyFor(first, { days: 2 }, newKey).key).not.toBe(first.key);
});

it('gives a payload that comes back its old key, also after two others', () => {
  const first = requestKeyFor(null, { days: 1 }, newKey);
  const second = requestKeyFor(first, { days: 2 }, newKey);
  const third = requestKeyFor(second, { days: 3 }, newKey);
  const again = requestKeyFor(third, { days: 1 }, newKey);
  expect(again.key).toBe(first.key);
  expect(new Set([first, second, third].map(({ key }) => key)).size).toBe(3);
  expect(requestKeyFor(again, { days: 3 }, newKey).key).toBe(third.key);
});
