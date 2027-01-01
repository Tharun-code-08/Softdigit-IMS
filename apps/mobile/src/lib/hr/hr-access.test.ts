import { beforeEach, describe, expect, it, vi } from 'vitest';

const h = vi.hoisted(() => ({ get: vi.fn() }));
vi.mock('@/api/client', () => ({ api: { get: h.get } }));

import { askHrAccess } from './hr-access';
import { closeDoorBy, forgetDoor, setDoor, useHrDoor } from './hr-door';
import { useAuthStore } from '@/store/authStore';

const open = { applies: true, state: 'OPEN', codeUntil: null, codeMinutes: 5, can: { changePeople: true }, ownEmployeeId: 'e1', twoStep: null };
const access = () => useHrDoor.getState().access;

beforeEach(() => {
  h.get.mockReset();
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
