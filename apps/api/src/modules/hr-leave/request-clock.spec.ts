import { dueSteps, type Unanswered } from './request-clock';

/** Sent on Monday 21 December at 10:26 in India. */
const at = (time: string) => new Date(`2026-12-${time.replace(' ', 'T')}:00+05:30`);
const SENT = at('21 10:26');
const waits = (facts: Partial<Unanswered> = {}): Unanswered => ({
  waitsFor: 'MANAGER', waitingSince: SENT, remindedAt: null, movedAt: null, ownerToldAt: null, days: { remind: 1, toHr: 2, tellOwner: 4 }, ...facts,
});

describe('a request that nobody answers', () => {
  it.each<[string, string, Partial<Unanswered>, ReturnType<typeof dueSteps>]>([
    ['nothing in the first 24 hours', '22 10:25', {}, []],
    ['a reminder after them', '22 10:26', {}, ['REMIND']],
    ['one reminder only', '22 10:36', { remindedAt: at('22 10:26') }, []],
    ['on to HR after 48 hours', '23 10:26', { remindedAt: at('22 10:26') }, ['MOVE']],
    ['nothing more once HR has it', '23 10:36', { waitsFor: 'HR', remindedAt: at('22 10:26'), movedAt: at('23 10:26') }, []],
    ['the Owner is told after 96 hours from sending, not from the move', '25 10:26', { waitsFor: 'HR', remindedAt: at('22 10:26'), movedAt: at('23 10:26') }, ['TELL_OWNER']],
    ['the Owner is told once', '26 10:26', { waitsFor: 'HR', remindedAt: at('22 10:26'), movedAt: at('23 10:26'), ownerToldAt: at('25 10:26') }, []],
  ])('with a manager: %s', (_, now, facts, due) => {
    expect(dueSteps(waits(facts), at(now))).toEqual(due);
  });

  it.each(['HR', 'OWNER'] as const)('with %s from the start: never moved', (waitsFor) => {
    const steps = (now: string, facts: Partial<Unanswered> = {}) => dueSteps(waits({ waitsFor, ...facts }), at(now));
    expect(steps('22 10:26')).toEqual(['REMIND']);
    expect(steps('23 10:26', { remindedAt: at('22 10:26') })).toEqual([]);
    expect(steps('25 10:26', { remindedAt: at('22 10:26') })).toEqual(['TELL_OWNER']);
  });

  it('takes the days of the request', () => {
    expect(dueSteps(waits({ days: { remind: 3, toHr: 5, tellOwner: 9 } }), at('23 10:26'))).toEqual([]);
    expect(dueSteps(waits({ days: { remind: 3, toHr: 5, tellOwner: 9 } }), at('24 10:26'))).toEqual(['REMIND']);
  });

  describe('when nobody looked for some days', () => {
    it('does not remind somebody it is taken from, and nobody of what is older', () => {
      expect(dueSteps(waits(), at('23 12:00'))).toEqual(['MOVE']);
      expect(dueSteps(waits({ waitsFor: 'HR', movedAt: at('23 12:00') }), at('23 12:10'))).toEqual([]);
      expect(dueSteps(waits({ waitsFor: 'HR' }), at('26 12:00'))).toEqual(['TELL_OWNER']);
      expect(dueSteps(waits({ waitsFor: 'HR', ownerToldAt: at('26 12:00') }), at('26 12:10'))).toEqual([]);
    });

    it('moves it and tells the Owner in one go', () => {
      expect(dueSteps(waits(), at('26 12:00'))).toEqual(['MOVE', 'TELL_OWNER']);
    });
  });
});
