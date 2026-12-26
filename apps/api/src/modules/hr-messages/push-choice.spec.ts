import type { NoticeKind } from './my-notices';
import { pushesFor, type Candidate } from './push-choice';
import { isNight, nextAt } from './push-times';

const NOW = new Date('2026-12-24T10:00:00Z');
const minutesAgo = (minutes: number) => new Date(NOW.getTime() - minutes * 60_000);
/** The list has the newest first. */
const notice = (id: string, kind: NoticeKind, ago = 5, more: Partial<Candidate> = {}): Candidate =>
  ({ id, kind, title: 'Your leave was rejected', about: 'Mon 28 Dec. Open it to see why', at: minutesAgo(ago), target: { place: 'LEAVE', id: 'r1' }, isNew: true, ...more });
const choose = (notices: Candidate[], { told = [] as string[], registeredAt = minutesAgo(60), night = false, isHeard = (_: NoticeKind): boolean => true } = {}) =>
  pushesFor(notices, { told, registeredAt }, { now: NOW, isNight: night, isHeard });
const sent = (...given: Parameters<typeof choose>) => choose(...given).pushes.map(({ title }) => title);

describe('which notices go to a phone', () => {
  it('a fixed phrase, and for the app the kind, the place and the id that the list gives', () => {
    expect(choose([notice('n1', 'LEAVE_REJECTED')])).toEqual({ pushes: [{ title: 'Your leave was rejected', data: { type: 'LEAVE_REJECTED', place: 'LEAVE', id: 'r1' }, of: ['n1'] }], silent: [], isHeldBack: false });
    expect(choose([notice('n1', 'WORK', 5, { target: { place: 'PROFILE', id: null } })]).pushes[0].data).toEqual({ type: 'WORK', place: 'PROFILE' });
  });

  it('only what is new since the phone gave its address, is not told and was not opened', () => {
    expect(sent([notice('old', 'WORK', 61)])).toEqual([]);
    expect(sent([notice('told', 'WORK')], { told: ['told'] })).toEqual([]);
    expect(sent([notice('opened', 'WORK', 5, { isNew: false })])).toEqual([]);
  });

  it('nothing that is older than two days, for example after the server was down', () => {
    const registeredAt = minutesAgo(30 * 24 * 60);
    expect(sent([notice('a', 'WORK', 47 * 60), notice('b', 'WORK', 49 * 60)], { registeredAt })).toHaveLength(1);
  });

  it('up to three one by one, the newest last, and more of them in one', () => {
    const [a, b, c, d] = [notice('a', 'LEAVE_APPROVED', 1), notice('b', 'SHIFT_CHANGED', 2), notice('c', 'WORK', 3), notice('d', 'CHECK_IN_RULE', 4)];
    expect(choose([a, b, c]).pushes.map(({ of }) => of)).toEqual([['c'], ['b'], ['a']]);
    expect(choose([a, b, c, d]).pushes).toEqual([{ title: 'You have new notices', data: { type: 'SEVERAL', place: 'NOTICES' }, of: ['d', 'c', 'b', 'a'] }]);
  });

  it('never hides one about the login or the account among many', () => {
    const many = [notice('a', 'LEAVE_APPROVED', 1), notice('b', 'BANK_ACCOUNT', 2), notice('c', 'WORK', 3), notice('d', 'CHECK_IN_RULE', 4)];
    expect(choose(many).pushes.map(({ of }) => of)).toEqual([['b'], ['d', 'c', 'a']]);
  });

  it('holds back at night what is not about the own request, the own shift or the login, and does not count it as told', () => {
    const night = choose([notice('a', 'LEAVE_APPROVED', 1), notice('b', 'TEAM_REQUEST', 2), notice('c', 'NEW_PHONE', 3), notice('d', 'SHIFT_CHANGED', 4)], { night: true });
    expect(night.pushes.map(({ of }) => of)).toEqual([['d'], ['c'], ['a']]);
    expect(night.isHeldBack).toBe(true);
    expect(choose([notice('a', 'LEAVE_APPROVED', 1)], { night: true }).isHeldBack).toBe(false);
  });

  it('what somebody does not want to hear is done with, and does not come when they switch it on again', () => {
    expect(choose([notice('a', 'WORK'), notice('b', 'LEAVE_REJECTED')], { isHeard: (kind) => kind !== 'WORK' })).toMatchObject({ pushes: [{ of: ['b'] }], silent: ['a'] });
    // At night too.
    expect(choose([notice('a', 'WORK')], { night: true, isHeard: () => false })).toEqual({ pushes: [], silent: ['a'], isHeldBack: false });
  });
});

describe('the night', () => {
  const india = (time: string) => new Date(`2026-12-24T${time}+05:30`);
  it('is from 21:00 to 07:00 by the clocks of the company', () => {
    expect(['06:59:59', '07:00:00', '20:59:59', '21:00:00', '00:00:00'].map((time) => isNight(india(time), 'Asia/Kolkata'))).toEqual([true, false, false, true, true]);
    expect(isNight(india('07:00:00'), 'Europe/London')).toBe(true);
  });

  it('finds the next time the clocks show an hour, today or tomorrow', () => {
    expect(nextAt(7 * 60, india('06:00:00'), 'Asia/Kolkata')).toEqual(india('07:00:00'));
    expect(nextAt(7 * 60, india('07:00:00'), 'Asia/Kolkata')).toEqual(new Date('2026-12-25T07:00:00+05:30'));
  });
});
