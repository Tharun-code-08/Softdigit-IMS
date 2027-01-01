import { expect, it } from 'vitest';
import { statusTone, statusWord, type StatusName } from './status-words';

it('has a word and a colour for a status, also for one of a newer server', () => {
  expect([statusWord('for-hr'), statusTone('for-hr')]).toEqual(['Waiting for HR', 'warning']);
  for (const status of ['on-the-moon' as StatusName, undefined]) expect([statusWord(status), statusTone(status)]).toEqual(['Something new', 'default']);
});
