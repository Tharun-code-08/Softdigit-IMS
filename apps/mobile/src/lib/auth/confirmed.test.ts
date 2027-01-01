import { beforeEach, describe, expect, it } from 'vitest';
import { useAuthStore } from '@/store/authStore';
import { whenConfirmed } from './confirmed';

const user = { id: 'u1', email: null, name: 'Ravi', role: 'ADMIN', shopId: null, permissions: [] };
const auth = () => useAuthStore.getState();
const soon = () => new Promise((resolve) => setTimeout(resolve, 0));

/** What the wait has come to so far. */
function watch(wait: Promise<boolean>) {
  const seen: { answer: boolean | null } = { answer: null };
  void wait.then((answer) => {
    seen.answer = answer;
  });
  return seen;
}

describe('waiting to hear who the person is now', () => {
  beforeEach(() => auth().clear());

  it('goes straight on after a sign-in, and when nobody is signed in', async () => {
    await expect(whenConfirmed()).resolves.toBe(false);
    auth().setSession('a', 'r', user);
    await expect(whenConfirmed()).resolves.toBe(true);
  });

  it.each([
    ['the renewal answers', () => auth().setSession('a2', 'r2', user), true],
    ['it does not answer in time', () => auth().confirm(), true],
    ['it is refused', () => auth().clear(), false],
  ])('holds after the app has opened until %s', async (_what, happens, answer) => {
    auth().openSaved('a', 'r', user);
    const seen = watch(whenConfirmed());
    auth().setOnboardingStage('DONE');
    await soon();
    expect(seen.answer).toBeNull();
    happens();
    await soon();
    expect(seen.answer).toBe(answer);
  });
});
