import { beforeEach, describe, expect, it, vi } from 'vitest';

const h = vi.hoisted(() => ({ get: vi.fn(), post: vi.fn() }));
vi.mock('@/api/client', () => ({ api: { get: h.get, post: h.post } }));

import { askHrAccess, confirmHrCode } from './hr-access';
import { askForHrCode, hrCodeMark } from './hr-code';
import { closeDoorBy, forgetDoor, setDoor, useHrDoor } from './hr-door';
import { useAuthStore } from '@/store/authStore';

const open = { applies: true, state: 'OPEN', codeUntil: null, codeMinutes: 5, can: { changePeople: true }, ownEmployeeId: 'e1', twoStep: null };
const access = () => useHrDoor.getState().access;

beforeEach(() => {
  h.get.mockReset();
  h.post.mockReset();
  useAuthStore.getState().clear();
  forgetDoor();
});

describe('asking how HR stands', () => {
  it('notes the answer for the pages', async () => {
    h.get.mockResolvedValue({ data: { success: true, data: open } });
    await askHrAccess();
    expect(h.get).toHaveBeenCalledWith('/auth/hr-access');
    expect(access()).toMatchObject({ state: 'OPEN', can: { changePeople: true }, ownEmployeeId: 'e1' });
  });

  it('does not open a door that closed while the answer was on its way', async () => {
    h.get.mockImplementation(async () => {
      closeDoorBy('HR_SIGN_IN_AGAIN');
      return { data: { data: open } };
    });
    await askHrAccess();
    expect(access()).toMatchObject({ state: 'SIGN_IN_AGAIN', ownEmployeeId: 'e1' });
  });

  it('brings nothing from a workspace that was left meanwhile', async () => {
    h.get.mockImplementation(async () => {
      forgetDoor();
      return { data: { data: open } };
    });
    await askHrAccess();
    expect(access()).toBeNull();
  });

  it('does not give the rights of one workspace to the next, when that one has answered first', async () => {
    const owner = { id: 'u1', email: 'u@example.test', name: 'U', role: 'OWNER', shopId: null, permissions: [], companyId: 'A' };
    useAuthStore.getState().setSession('a', 'r', owner);
    h.get.mockImplementation(async () => {
      useAuthStore.getState().setSession('b', 'r', { ...owner, companyId: 'B', role: 'ADMIN' });
      setDoor({ applies: false, state: 'OPEN', codeUntil: null, twoStep: null, can: { changePeople: false }, ownEmployeeId: 'e2' });
      return { data: { data: open } };
    });
    await askHrAccess();
    expect(access()).toMatchObject({ applies: false, can: { changePeople: false }, ownEmployeeId: 'e2' });
  });

  it('leads to the website with a server that has no such address', async () => {
    h.get.mockRejectedValue({ response: { status: 404, data: { error: { code: 'NOT_FOUND' } } } });
    await askHrAccess();
    expect(access()?.state).toBe('WEBSITE_ONLY');
  });

  it('knows nothing after a failure, or an answer that is none', async () => {
    h.get.mockRejectedValueOnce({ response: { status: 503 } });
    await expect(askHrAccess()).rejects.toBeTruthy();
    h.get.mockResolvedValueOnce({ data: '<html>Sign in to this Wi-Fi</html>' });
    await expect(askHrAccess()).rejects.toThrow('Could not open HR.');
    expect(access()).toBeNull();
  });
});

describe('typing the code', () => {
  const codeUntil = '2026-12-23T04:35:00.000Z';
  const taken = { data: { success: true, data: { state: 'OPEN', codeUntil } } };
  const noAnswer = { isAxiosError: true, message: 'Network Error' };
  const waits = () => askForHrCode(hrCodeMark());
  beforeEach(() => setDoor({ applies: true, state: 'OPEN', codeUntil: null, twoStep: null, can: { changePeople: true } }));

  it('lets the step go on that waited for it', async () => {
    h.post.mockResolvedValue(taken);
    const step = waits();
    await confirmHrCode('123456', 'sms');
    expect(h.post).toHaveBeenCalledWith('/auth/hr-access/confirm', { code: '123456', method: 'sms' });
    await expect(step).resolves.toBe(true);
    expect(access()).toMatchObject({ state: 'OPEN', codeUntil, can: { changePeople: true } });
  });

  it('goes on after a lost answer too, when the server has taken the code', async () => {
    h.post.mockRejectedValue(noAnswer);
    h.get.mockResolvedValue({ data: { data: { ...open, codeUntil } } });
    const step = waits();
    await confirmHrCode('123456', 'totp');
    await expect(step).resolves.toBe(true);
  });

  it('leaves the step waiting when the code was wrong, or nobody knows', async () => {
    const step = vi.fn();
    void waits().then(step);
    h.post.mockRejectedValueOnce({ response: { status: 400, data: { error: { code: 'CODE_WRONG', message: 'That code is not correct.' } } } });
    await expect(confirmHrCode('000000', 'sms')).rejects.toMatchObject({ response: { status: 400 } });
    expect(h.get).not.toHaveBeenCalled();

    h.post.mockRejectedValueOnce(noAnswer);
    h.get.mockResolvedValueOnce({ data: { data: open } });
    await expect(confirmHrCode('123456', 'sms')).rejects.toBe(noAnswer);
    expect(step).not.toHaveBeenCalled();
  });
});
