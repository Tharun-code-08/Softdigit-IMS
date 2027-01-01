import { describe, expect, it } from 'vitest';
import { NotSentError } from '@/lib/errors';
import { checkStep, inState, isAnswer, isGone, nothingToSee, RepeatKeys, SAME_TRY_MS, settleStep, stepKey, type StepDeps } from './step-rules';

type Order = { status: string };
const answer = (status: number, message = 'No') => ({ isAxiosError: true, response: { status, data: { success: false, error: { message } } } });
const silence = { isAxiosError: true, code: 'ERR_NETWORK', message: 'Network Error' };

/** The record as it reads now. */
function record(now: Order | null | Error): StepDeps<Order> & { read: () => number } {
  let read = 0;
  return {
    read: () => read,
    reread: async () => {
      read += 1;
      if (now instanceof Error) throw now;
      return now;
    },
    stands: inState('CONFIRMED', 'FULFILLED'),
  };
}

describe('a step that failed', () => {
  it('is done when the record stands as asked, whatever the answer was', async () => {
    expect(await settleStep(silence, record({ status: 'CONFIRMED' }))).toEqual({ end: 'done' });
    // The first tap went through, and its answer got lost.
    expect(await settleStep(answer(400, 'Cannot confirm'), record({ status: 'FULFILLED' }))).toEqual({ end: 'done' });
    expect(await settleStep(answer(409), record({ status: 'CONFIRMED' }))).toEqual({ end: 'done' });
  });

  it('is refused with the words of the server when the record is as before', async () => {
    expect(await settleStep(answer(400, 'Not enough stock for Rice'), record({ status: 'DRAFT' }))).toMatchObject({ end: 'refused', refusal: { message: 'Not enough stock for Rice' } });
  });

  it('is not known yet when no answer came and the record is as before, or cannot be read', async () => {
    expect(await settleStep(silence, record({ status: 'DRAFT' }))).toEqual({ end: 'unknown', note: null });
    expect(await settleStep(answer(502), record({ status: 'DRAFT' }))).toEqual({ end: 'unknown', note: null });
    expect(await settleStep(silence, record(new Error('offline')))).toEqual({ end: 'unknown', note: null });
    // An answer stays an answer, also when the record cannot be read.
    expect((await settleStep(answer(400), record(new Error('offline')))).end).toBe('refused');
  });

  it('is not looked up when the refusal is about the person, or nothing was sent', async () => {
    for (const error of [answer(401), answer(403), answer(426), answer(429), new NotSentError('You’re offline.')]) {
      const deps = record({ status: 'DRAFT' });
      expect([(await settleStep(error, deps)).end, deps.read()]).toEqual(['refused', 0]);
    }
  });

  it('stays not known when it was so before and the second try says nothing about the first', async () => {
    expect(await settleStep(new NotSentError('You’re offline.'), record({ status: 'DRAFT' }), true)).toEqual({ end: 'unknown', note: 'You’re offline.' });
    expect((await settleStep(answer(429), record({ status: 'DRAFT' }), true)).end).toBe('unknown');
  });

  it('says so when somebody else was faster with something else', async () => {
    type Shift = { status: string; actualCash: number; closedById: string };
    const mine = (shift: Shift | null) => (shift?.status !== 'CLOSED' ? 'open' : shift.actualCash === 500 && shift.closedById === 'me' ? 'done' : 'other');
    const settle = (now: Shift) => settleStep<Shift>(answer(400), { reread: async () => now, stands: mine });
    expect(await settle({ status: 'CLOSED', actualCash: 500, closedById: 'me' })).toEqual({ end: 'done' });
    expect(await settle({ status: 'CLOSED', actualCash: 700, closedById: 'asha' })).toEqual({ end: 'other' });
  });
});

describe('looking again after a lost answer', () => {
  const online = () => true;
  it('finds it, or says that nothing has changed yet', async () => {
    expect(await checkStep(record({ status: 'CONFIRMED' }), online)).toEqual({ end: 'done' });
    expect(await checkStep(record({ status: 'DRAFT' }), online)).toEqual({ end: 'unknown', note: 'Nothing has changed yet. It may still be on its way.' });
    expect(await checkStep(record(new Error('x')), online)).toMatchObject({ end: 'unknown', note: expect.stringMatching(/^Couldn’t check/) });
  });

  it('asks nobody without a signal', async () => {
    const deps = record({ status: 'CONFIRMED' });
    expect([(await checkStep(deps, () => false)).end, deps.read()]).toEqual(['unknown', 0]);
  });
});

it('a deleted draft is done once it is gone, and an email can never be seen in the record', () => {
  expect([isGone(null), isGone({ status: 'DRAFT' }), nothingToSee(), inState('POSTED')(null)]).toEqual(['done', 'open', 'open', 'open']);
});

describe('the keys of steps', () => {
  it('name the record and the step', () => {
    expect(stepKey('gr-1', 'post')).toBe('gr-1:post');
  });

  it('stay the same for an email until an answer has come, and are new for the next one', () => {
    let made = 0;
    const keys = new RepeatKeys(() => `k${(made += 1)}`);
    expect([keys.take('email'), keys.take('email'), keys.take('remind')]).toEqual(['k1', 'k1', 'k2']);
    keys.drop('email');
    expect([keys.take('email'), keys.take('remind')]).toEqual(['k3', 'k2']);
  });

  it('are new after a while, as a quote that is sent again the next day is not the one from yesterday', () => {
    let made = 0;
    let now = 1_000;
    const keys = new RepeatKeys(() => `k${(made += 1)}`, () => now);
    const first = keys.take('resend');
    now += SAME_TRY_MS - 1;
    expect(keys.take('resend')).toBe(first);
    now += 1;
    // The page still says that no answer has come.
    expect(keys.take('resend', true)).toBe(first);
    expect(keys.take('resend')).not.toBe(first);
  });

  it('take for an answer only what the server has said about the step itself', async () => {
    const draft = record({ status: 'DRAFT' });
    expect([isAnswer({ end: 'done' }), isAnswer({ end: 'other' }), isAnswer(await settleStep(answer(400), draft))]).toEqual([true, true, true]);
    for (const error of [answer(403), answer(429), silence, new NotSentError('You’re offline.')]) expect(isAnswer(await settleStep(error, draft))).toBe(false);
  });
});
