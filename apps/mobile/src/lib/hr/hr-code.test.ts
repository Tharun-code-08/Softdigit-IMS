import { beforeEach, describe, expect, it } from 'vitest';
import { askForHrCode, giveUpHrCode, hrCodeMark, hrCodeTaken, useHrCodeAsked } from './hr-code';
import { closeDoorBy, setDoor, type HrAccess } from './hr-door';
import { DEFAULT_LOCK_SETTINGS } from '@/lib/auth/app-lock-rules';
import { useAuthStore } from '@/store/authStore';
import { useLockStore } from '@/store/lockStore';

const user = { id: 'u1', email: 'u@example.test', name: 'U', role: 'OWNER', shopId: null, permissions: [], companyId: 'A' };
const open: HrAccess = { applies: true, state: 'OPEN', codeUntil: null, twoStep: null };
const isAsked = () => useHrCodeAsked.getState().asked;

beforeEach(() => {
  giveUpHrCode();
  useAuthStore.getState().setSession('a', 'r', user);
  useLockStore.setState({ ready: true, locked: false, canLock: true, settings: { ...DEFAULT_LOCK_SETTINGS }, backgroundedAt: null, backgroundedRan: null });
  setDoor(open);
});

describe('a step that waits for the code', () => {
  it('goes on with every other one that waits, after one code', async () => {
    const steps = [askForHrCode(hrCodeMark()), askForHrCode(hrCodeMark())];
    expect(isAsked()).toBe(true);
    hrCodeTaken();
    expect(isAsked()).toBe(false);
    await expect(Promise.all(steps)).resolves.toEqual([true, true]);
  });

  it('asks nothing when a code was typed while it was on its way', async () => {
    const before = hrCodeMark();
    hrCodeTaken();
    await expect(askForHrCode(before)).resolves.toBe(true);
    expect(isAsked()).toBe(false);
  });

  it('asks again for the next one: how long a code counts is for the server to say', () => {
    hrCodeTaken();
    void askForHrCode(hrCodeMark());
    expect(isAsked()).toBe(true);
  });

  it('ends when nobody types one, and the next step can ask anew', async () => {
    const step = askForHrCode(hrCodeMark());
    giveUpHrCode();
    await expect(step).resolves.toBe(false);
    void askForHrCode(hrCodeMark());
    expect(isAsked()).toBe(true);
  });
});

describe('nobody types a code any more', () => {
  it.each([
    ['the app locks', () => useLockStore.getState().lock()],
    ['HR closes', () => closeDoorBy('HR_SIGN_IN_AGAIN')],
    ['the person signs out', () => useAuthStore.getState().clear()],
    ['the workspace is another one', () => useAuthStore.getState().setSession('b', 'r', { ...user, companyId: 'B' })],
  ])('once %s', async (_what, happens) => {
    const step = askForHrCode(hrCodeMark());
    happens();
    await expect(step).resolves.toBe(false);
    expect(isAsked()).toBe(false);
  });

  it('but the app in the background is no reason: the code comes in another app', () => {
    void askForHrCode(hrCodeMark());
    useLockStore.getState().setBackgroundedAt(1_000);
    expect(isAsked()).toBe(true);
  });

  it('and nothing is asked while the app is locked or HR is closed', async () => {
    useLockStore.getState().lock();
    await expect(askForHrCode(hrCodeMark())).resolves.toBe(false);
    useLockStore.getState().unlock();
    closeDoorBy('HR_SIGN_IN_AGAIN');
    await expect(askForHrCode(hrCodeMark())).resolves.toBe(false);
  });
});

it('a step for one workspace never goes on in another one', async () => {
  const before = hrCodeMark();
  useAuthStore.getState().setSession('b', 'r', { ...user, companyId: 'B' });
  setDoor(open);
  hrCodeTaken();
  await expect(askForHrCode(before)).resolves.toBe(false);
  expect(isAsked()).toBe(false);
});
