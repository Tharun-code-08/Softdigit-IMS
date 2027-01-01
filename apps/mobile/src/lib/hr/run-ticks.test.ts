import { beforeEach, expect, it } from 'vitest';
import { closeDoorBy, setDoor } from './hr-door';
import { point } from './run-fixtures';
import { afterRefusal, changeTicks, NO_TICKS, ticksOf, useRunTicks, withTick } from './run-ticks';
import { useAuthStore } from '@/store/authStore';

const user = { id: 'u1', email: 'u@example.test', name: 'U', role: 'OWNER', shopId: null, permissions: [], companyId: 'A' };
const draft = { id: 'r1', status: 'DRAFT', returnedAt: null };
const ticked = (run: Parameters<typeof ticksOf>[1]) => [...ticksOf(useRunTicks.getState(), run).ticked];
const tick = (hash: string, isOn = true) => changeTicks(draft, (now) => withTick(now, hash, isOn));

beforeEach(() => {
  useAuthStore.getState().setSession('a', 'r', user);
  setDoor({ applies: true, state: 'OPEN', codeUntil: null, twoStep: null });
  useRunTicks.setState({ of: {} });
});

it('the ticks of a draft stay, one by one', () => {
  tick('a');
  tick('b');
  tick('a', false);
  expect([ticked(draft), ticked({ ...draft, id: 'r2' })]).toEqual([['b'], []]);
  // The same object each time, or the page would be drawn without end.
  expect(ticksOf(useRunTicks.getState(), { ...draft, id: 'r2' })).toBe(NO_TICKS);
});

it('none counts once the run is in review, nor after it was sent back', () => {
  tick('a');
  expect([ticked({ ...draft, status: 'REVIEW' }), ticked({ ...draft, returnedAt: '2027-02-02T05:00:00.000Z' })]).toEqual([[], []]);
});

it('after a refusal what was shown is known, and the ticks are still there', () => {
  tick('NO_BANK-4');
  changeTicks(draft, (now) => afterRefusal(now, [point('NO_BANK', '4', 'Devi Nair'), point('NET_CHANGED', '1', 'Asha Rao')]));
  const { ticked: kept, known } = ticksOf(useRunTicks.getState(), draft);
  expect([[...kept], [...(known ?? [])]]).toEqual([['NO_BANK-4'], ['NO_BANK-4', 'NET_CHANGED-1']]);
});

it('they go with the person, the workspace, and when HR closes', () => {
  tick('a');
  useAuthStore.getState().setSession('a2', 'r2', { ...user });
  expect(ticked(draft)).toEqual(['a']);
  useAuthStore.getState().setSession('b', 'r', { ...user, companyId: 'B' });
  expect(ticked(draft)).toEqual([]);

  tick('a');
  closeDoorBy('HR_SIGN_IN_AGAIN');
  expect(ticked(draft)).toEqual([]);
});
