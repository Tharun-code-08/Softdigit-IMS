import { beforeEach, expect, it } from 'vitest';
import { forgetDoor, setDoor } from './hr-door';
import { mayDoLessNow } from './hr-refused';
import { useAuthStore } from '@/store/authStore';

const admin = { id: 'u1', email: 'u@example.test', name: 'U', role: 'ADMIN', shopId: null, permissions: ['employee:read', 'employee:write'], companyId: 'A' };
const refusal = (code: string, status = 403) => ({ response: { status, data: { success: false, error: { code, message: 'Why.' } } } });
/** Each test begins long after the one before. */
let now = 0;

beforeEach(() => {
  now += 3_600_000;
  useAuthStore.getState().setSession('a', 'r', admin);
  forgetDoor();
  setDoor({ applies: true, state: 'OPEN', codeUntil: null, twoStep: null, can: { changePeople: true } });
});

it('is news for somebody of whom the phone thinks that they change people', () => {
  expect(mayDoLessNow(refusal('PEOPLE_READ_ONLY'), '/hr-leave/requests', now)).toBe(true);
});

it('is no news for somebody who only looks', () => {
  setDoor({ can: { changePeople: false } });
  expect(mayDoLessNow(refusal('PEOPLE_READ_ONLY'), '/hr-home', now)).toBe(false);
  useAuthStore.getState().setSession('a', 'r', { ...admin, permissions: ['employee:read'] });
  setDoor({ can: { changePeople: true } });
  expect(mayDoLessNow(refusal('PEOPLE_READ_ONLY'), '/hr-home', now)).toBe(false);
});

it('a missing right is news at an address of HR, and nowhere else', () => {
  expect(['/products', '/me/config', '/employeesx', undefined].map((path) => mayDoLessNow(refusal('FORBIDDEN'), path, now))).toEqual([false, false, false, false]);
  expect(mayDoLessNow(refusal('FORBIDDEN'), '/payroll/changes', now)).toBe(true);
});

it('is asked once for all that is refused in the same minute', () => {
  const asked = [0, 1_000, 59_000, 60_000].map((later) => mayDoLessNow(refusal('FORBIDDEN'), '/employees/e1', now + later));
  expect(asked).toEqual([true, false, false, true]);
});

it('is nothing for every other refusal', () => {
  for (const error of [refusal('OWN_RECORD'), refusal('HR_SIGN_IN_AGAIN'), refusal('PEOPLE_READ_ONLY', 409), { response: { status: 403 } }, new Error('x'), null]) expect(mayDoLessNow(error, '/employees', now)).toBe(false);
});
