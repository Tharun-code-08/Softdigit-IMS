import { describe, expect, it, vi } from 'vitest';
import type { NumberKind, PayInput } from './input-types';
import { noAnswer, refusal, typedInput } from './run-fixtures';
import { hasArrived, isAsKnown, isSameNumber, keyRing, NOBODY_KNOWS, ONE_LOST, saveInTurn, sentNumber, storedIn, takeOutRequest, valueIn, type Stored } from './save-in-turn';

const days = (id: string, number: string) => typedInput(id, 'UNPAID_DAYS', { number });
const hours = (id: string, number: string) => typedInput(id, 'EXTRA_HOURS', { number });
type Saved = Stored<NumberKind>;

/** Sends two numbers. `answers`: what comes back for each, or is thrown. `now`: what is stored when it is read again. */
function save(answers: unknown[], now: Saved | null = null) {
  const send = vi.fn(async (_kind: NumberKind): Promise<PayInput | null> => {
    const answer = answers.shift();
    if (answer === null || (typeof answer === 'object' && answer !== null && 'kind' in answer)) return answer as PayInput | null;
    throw answer;
  });
  const read = vi.fn(async () => now);
  const end = saveInTurn<NumberKind>({ changed: ['UNPAID_DAYS', 'EXTRA_HOURS'], typed: { UNPAID_DAYS: '2', EXTRA_HOURS: '4' }, stored: {}, send, read });
  return end.then((found) => ({ ...found, sent: send.mock.calls.length, wasRead: read.mock.calls.length }));
}

describe('numbers as text', () => {
  it('are compared by what they are, and none is not 0', () => {
    expect([isSameNumber('208.0', '208'), isSameNumber('', '0'), isSameNumber('', ''), isSameNumber('2', '3')]).toEqual([true, false, true, false]);
  });

  it('are sent as the server reads them, and nothing odd is ever taken for an empty field', () => {
    expect(['5.', '.5', ' 007 ', '', '0', 'two', '-1', '.', '1,5'].map(sentNumber)).toEqual(['5', '0.5', '7', '', '0', 'two', '-1', '.', '1,5']);
  });

  it('are found by their kind', () => {
    const stored = storedIn([days('i1', '2'), typedInput('a', 'EARNING', { amount: '500.00' })], ['UNPAID_DAYS', 'HOURS'] as const);
    expect([stored, valueIn(stored.UNPAID_DAYS), valueIn(stored.HOURS), valueIn(typedInput('p', 'PAY_BEFORE', { amount: '0.00' }))]).toEqual([{ UNPAID_DAYS: days('i1', '2') }, '2', '', '0.00']);
  });
});

it('a key stays while the same is sent, and is another one once it has done its work', () => {
  let made = 0;
  const keys = keyRing(() => `k${(made += 1)}`);
  const first = keys.keyFor('HOURS', { number: '4' });
  expect([keys.keyFor('HOURS', { number: '4' }), keys.keyFor('FREE_DAYS', { number: '4' }), keys.keyFor('HOURS', { number: '5' }), keys.keyFor('HOURS', { number: '4' })]).toEqual([first, 'k2', 'k3', first]);
  keys.forget('HOURS');
  expect(keys.keyFor('HOURS', { number: '4' })).toBe('k4');
  expect(takeOutRequest('i1')).toMatchObject({ method: 'DELETE', path: '/payroll/inputs/i1' });
});

describe('several numbers, one after the other', () => {
  it('are all stored when nothing stops them', async () => {
    expect(await save([days('n1', '2'), hours('n2', '4')])).toMatchObject({ saved: ['UNPAID_DAYS', 'EXTRA_HOURS'], stored: { UNPAID_DAYS: { id: 'n1' }, EXTRA_HOURS: { id: 'n2' } }, problem: null, wasRead: 0 });
    // One that is taken out is not there any more.
    expect((await save([null, hours('n2', '4')])).stored.UNPAID_DAYS).toBeUndefined();
  });

  it('stop at a refusal, which stands at its field, with what was saved before it', async () => {
    const end = await save([days('n1', '2'), refusal(400, 'VALIDATION', 'Type 0.01 to 744 hours.', { field: 'number' })]);
    expect(end).toMatchObject({ saved: ['UNPAID_DAYS'], stored: { UNPAID_DAYS: { id: 'n1' } }, isUnsure: false, problem: { fields: { EXTRA_HOURS: 'Type 0.01 to 744 hours.' }, window: '' }, wasRead: 0 });
    expect((await save([refusal(400, 'VALIDATION', 'Write why.', { field: 'reason' })])).problem).toEqual({ fields: { reason: 'Write why.' }, window: '' });
    expect(await save([refusal(409, 'RUN_NOT_DRAFT', 'The run is no longer a draft.')])).toMatchObject({ saved: [], sent: 1, problem: { fields: {}, window: 'The run is no longer a draft.' } });
  });

  it('read again when somebody else has typed one meanwhile, and never write over it', async () => {
    const changed = refusal(409, 'CHANGED_MEANWHILE', 'x', { by: 'Meena Iyer' });
    const end = await save([changed], { UNPAID_DAYS: days('i9', '5') });
    expect(end).toMatchObject({ saved: [], stored: { UNPAID_DAYS: { id: 'i9' } }, isUnsure: false, sent: 1 });
    expect(end.problem?.window).toBe('Changed by Meena Iyer. This was not saved. The numbers were read again. Look at them, then save again.');
    // Without the newest ones the next try has to read first.
    expect(await save([changed])).toMatchObject({ stored: {}, isUnsure: true });
  });

  it('are done when only the last answer was lost and the number is stored', async () => {
    expect(await save([days('n1', '2'), noAnswer], { UNPAID_DAYS: days('n1', '2'), EXTRA_HOURS: hours('n2', '4.00') })).toMatchObject({ saved: ['UNPAID_DAYS', 'EXTRA_HOURS'], problem: null, isUnsure: false });
  });

  it('do not go on after a lost answer, also when that number is stored', async () => {
    expect(await save([noAnswer, hours('n2', '4')], { UNPAID_DAYS: days('n1', '2') })).toMatchObject({ saved: ['UNPAID_DAYS'], sent: 1, problem: { window: ONE_LOST } });
  });

  it('say that nobody knows what is stored when that cannot be read', async () => {
    expect(await save([noAnswer])).toMatchObject({ saved: [], isUnsure: true, problem: { window: NOBODY_KNOWS, mayBeSaved: true } });
    const other = await save([noAnswer], {});
    expect([other.isUnsure, other.problem?.window]).toEqual([false, 'No answer came. The numbers were read again. Look at them, then save again.']);
    // Once they were read, what is still typed is not stored. Neither is a number that somebody else was faster with.
    const faster = await save([refusal(409, 'CHANGED_MEANWHILE', 'x', { by: 'Meena Iyer' })]);
    expect([other, faster].map(({ problem }) => problem?.mayBeSaved)).toEqual([undefined, undefined]);
    // A fault of the server can come after the save too.
    expect((await save([refusal(500, 'INTERNAL', 'The server failed.')], {})).problem?.window).toMatch(/^The server failed\./);
  });
});

it('nobody saves over a number that they have not seen', () => {
  const known: Saved = { UNPAID_DAYS: days('i1', '2') };
  const kinds = ['UNPAID_DAYS', 'EXTRA_HOURS'] as const;
  const isKnown = (now: Saved) => isAsKnown<NumberKind>(now, known, { UNPAID_DAYS: '3', EXTRA_HOURS: '' }, kinds);
  // As it was, as it was typed, another one, and one that came in between.
  expect([isKnown(known), isKnown({ UNPAID_DAYS: days('n1', '3') }), isKnown({ UNPAID_DAYS: days('i9', '5') }), isKnown({}), isKnown({ ...known, EXTRA_HOURS: hours('i8', '1') })]).toEqual([true, true, false, false, false]);
});

it('a number whose answer never came is known to be stored once it is read', () => {
  const known: Saved = { UNPAID_DAYS: days('i1', '2') };
  const isStored = (now: Saved) => hasArrived<NumberKind>(now, known, ['UNPAID_DAYS', 'EXTRA_HOURS']);
  // As it was, the new number, one that was taken out, and one where there was none.
  expect([isStored({ UNPAID_DAYS: days('i1', '2.0') }), isStored({ UNPAID_DAYS: days('n1', '3') }), isStored({}), isStored({ ...known, EXTRA_HOURS: hours('n2', '4') })]).toEqual([false, true, true, true]);
});
