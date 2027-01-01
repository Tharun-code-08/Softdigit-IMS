import { beforeEach, describe, expect, it } from 'vitest';
import { closeDoorBy, describeDoor, doorCodeOf, doorNews, forgetDoor, isDoorClosed, readHrAccess, setDoor, timesOpened, useHrDoor, type HrAccess } from './hr-door';
import { useAuthStore } from '@/store/authStore';

const open: HrAccess = { applies: true, state: 'OPEN', codeUntil: null, twoStep: null, can: { changePeople: true }, ownEmployeeId: 'e1' };
const refusal = (status: number, code: string) => ({ response: { status, data: { success: false, error: { code, message: 'Why.' } } } });
const user = { id: 'u1', email: 'u@example.test', name: 'U', role: 'OWNER', shopId: null, permissions: [], companyId: 'A' };
const state = () => useHrDoor.getState().access?.state;

beforeEach(forgetDoor);

describe('why HR refused', () => {
  it.each(['HR_SIGN_IN_AGAIN', 'HR_NEEDS_OTHER_SIGN_IN', 'HR_TWO_STEP_REQUIRED', 'HR_NEEDS_OWN_PASSWORD', 'HR_NEEDS_NEW_TWO_STEP', 'HR_NEEDS_EMAIL', 'HR_WEBSITE_ONLY', 'HR_CODE_REQUIRED'])('is read from a 403: %s', (code) => {
    expect(doorCodeOf(refusal(403, code))).toBe(code);
    // About somebody else, on the page of the roles.
    expect(doorCodeOf(refusal(409, code))).toBeNull();
  });

  it('is read from a file that was refused too', () => {
    const bytes = new TextEncoder().encode(JSON.stringify(refusal(403, 'HR_SIGN_IN_AGAIN').response.data));
    expect(doorCodeOf({ response: { status: 403, data: bytes.buffer } })).toBe('HR_SIGN_IN_AGAIN');
  });

  it('is nothing for every other refusal', () => {
    for (const error of [refusal(403, 'OWN_RECORD'), refusal(403, 'toString'), { response: { status: 403 } }, new Error('x'), null]) expect(doorCodeOf(error)).toBeNull();
  });
});

describe('the answer about the door', () => {
  it('is taken as it is', () => {
    expect(readHrAccess(open)).toEqual(open);
    expect(readHrAccess({ applies: false, state: 'OPEN' })).toEqual({ applies: false, state: 'OPEN', codeUntil: null, twoStep: null });
  });

  it('is no answer without its first word', () => {
    for (const raw of [null, undefined, {}, '<html>', { state: 'OPEN' }]) expect(readHrAccess(raw)).toBeNull();
  });

  it('leads to the website for a state this build does not know', () => {
    expect(readHrAccess({ applies: true, state: 'SOMETHING_NEW' })?.state).toBe('WEBSITE_ONLY');
  });
});

describe('the door', () => {
  it('closes by a refusal and keeps what is known about the person', () => {
    setDoor(open);
    closeDoorBy('HR_NEEDS_OTHER_SIGN_IN');
    expect(useHrDoor.getState().access).toMatchObject({ state: 'OTHER_SIGN_IN_REQUIRED', codeUntil: null, can: { changePeople: true }, ownEmployeeId: 'e1' });
    expect(isDoorClosed()).toBe(true);
  });

  it('stays open for a step that only needs a code', () => {
    setDoor(open);
    closeDoorBy('HR_CODE_REQUIRED');
    expect(state()).toBe('OPEN');
  });

  it('does not close for somebody of whom nothing is asked', () => {
    setDoor({ ...open, applies: false, state: 'TWO_STEP_REQUIRED' });
    expect(isDoorClosed()).toBe(false);
  });

  it('does not believe a refusal that was sent before it opened', () => {
    const sentAt = timesOpened();
    closeDoorBy('HR_SIGN_IN_AGAIN', sentAt);
    setDoor(open);
    closeDoorBy('HR_SIGN_IN_AGAIN', sentAt);
    expect(state()).toBe('OPEN');
    closeDoorBy('HR_SIGN_IN_AGAIN', timesOpened());
    expect(state()).toBe('SIGN_IN_AGAIN');
  });

  it('takes from an older answer only who the person is', () => {
    const before = doorNews();
    closeDoorBy('HR_TWO_STEP_REQUIRED');
    expect(doorNews()).toBeGreaterThan(before);
    describeDoor(open);
    expect(useHrDoor.getState().access).toMatchObject({ state: 'TWO_STEP_REQUIRED', can: { changePeople: true }, ownEmployeeId: 'e1' });
  });
});

describe('another person or workspace', () => {
  it('starts without what was known, and without a late refusal to the one before', () => {
    useAuthStore.getState().setSession('a', 'r', user);
    setDoor(open);
    const sentAt = timesOpened();

    // The same person in the same workspace: a renewed sign-in changes nothing.
    useAuthStore.getState().setSession('a2', 'r2', { ...user });
    expect(state()).toBe('OPEN');

    useAuthStore.getState().setSession('b', 'r3', { ...user, companyId: 'B' });
    expect(useHrDoor.getState().access).toBeNull();
    closeDoorBy('HR_SIGN_IN_AGAIN', sentAt);
    expect(useHrDoor.getState().access).toBeNull();
  });

  it('starts anew when the same person no longer works for HR', () => {
    useAuthStore.getState().setSession('a', 'r', { ...user, role: 'ADMIN', isHr: true });
    setDoor(open);
    useAuthStore.getState().setSession('a2', 'r2', { ...user, role: 'ADMIN' });
    expect(useHrDoor.getState().access).toBeNull();
  });

  it('is forgotten on sign-out', () => {
    useAuthStore.getState().setSession('a', 'r', user);
    setDoor(open);
    useAuthStore.getState().clear();
    expect(useHrDoor.getState().access).toBeNull();
  });
});
