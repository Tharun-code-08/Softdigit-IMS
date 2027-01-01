import { expect, it } from 'vitest';
import { reasonProblem } from './reasons';

it('takes a reason that says something, and no longer one than the server does', () => {
  expect([reasonProblem('  '), reasonProblem(' ab '), reasonProblem('abc'), reasonProblem('a'.repeat(500)), reasonProblem('a'.repeat(501))])
    .toEqual(['Say why', 'Say why in at least 3 letters', null, null, 'At most 500 letters']);
});
