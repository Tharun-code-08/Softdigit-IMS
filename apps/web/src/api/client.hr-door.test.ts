import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { AxiosAdapter, InternalAxiosRequestConfig } from 'axios';
import { api, applyAccessToken } from './client';
import { getApiErrorMessage } from '@/lib/api-error';
import { giveUpCodeSteps, setDoor, useHrDoor, watchDoor } from '@/lib/hr-door';
import { useAuthStore } from '@/store/authStore';

const user = { id: 'owner', name: 'Owner', email: 'owner@example.test', role: 'OWNER', permissions: [], shopId: null };
const open = { applies: true, state: 'OPEN' as const, codeUntil: null, twoStep: null };
const adapter = api.defaults.adapter;

/** Everything that was sent, and what the server refuses it with. */
let sent: InternalAxiosRequestConfig[];
let refusal: { status: number; code: string; asFile?: true } | null;
const server: AxiosAdapter = async (config) => {
  sent.push(config);
  if (!refusal) return { data: { success: true, data: { ok: true } }, status: 200, statusText: 'OK', headers: {}, config };
  const { status, code, asFile } = refusal;
  const body = { success: false, error: { code, message: `Refused: ${code}` } };
  throw Object.assign(new Error(code), { isAxiosError: true, config, response: { status, data: asFile ? new Blob([JSON.stringify(body)]) : body, headers: {}, config } });
};
const lines = () => sent.map(({ method, url }) => `${method} ${url}`);
const settled = () => new Promise((resolve) => setTimeout(resolve, 0));
const stateOfDoor = () => useHrDoor.getState().access?.state;

let leave: () => void;
beforeEach(() => {
  sent = [];
  refusal = null;
  api.defaults.adapter = server;
  useAuthStore.getState().setSession('token', user as never);
  applyAccessToken('token');
  leave = watchDoor();
  setDoor(open);
});
afterEach(() => {
  leave();
  api.defaults.adapter = adapter;
  applyAccessToken(null);
});

const later = { state: 'OPEN' as const, codeUntil: '2027-01-05T10:05:00.000Z' };

describe('a step that needs a fresh code', () => {
  it.each(['/attendance?date=2026-12-24', '/attendance/month', '/check-in-rules/e1', '/employees', '/employees/e1', 'payroll/runs', '/staff-logins/available', '/hr-history', '/hr-setup/available', '/hr-shops', '/hr-holidays?year=2027', '/hr-home', '/hr-home/today', '/hr-extra/confirm', '/hr-notice/people', '/shifts', '/roster', '/hr-roles'])('waits for it at %s', async (url) => {
    refusal = { status: 403, code: 'HR_CODE_REQUIRED' };
    const answer = api.get(url);
    await settled();
    expect(useHrDoor.getState().needsCode).toBe(true);
    refusal = null;
    setDoor(later, true);
    await answer;
    expect(sent).toHaveLength(2);
  });

  it('is sent again with the sign-in of that moment', async () => {
    refusal = { status: 403, code: 'HR_CODE_REQUIRED' };
    const answer = api.post('/payroll/runs', { periodYear: 2027 });
    await settled();
    useAuthStore.getState().setSession('newer', user as never);
    refusal = null;
    setDoor(later, true);
    expect((await answer).data.data).toEqual({ ok: true });
    expect(lines()).toEqual(['post /payroll/runs', 'post /payroll/runs']);
    expect(JSON.parse(String(sent[1].data))).toEqual({ periodYear: 2027 });
    expect(sent[1].headers.get('Authorization')).toBe('Bearer newer');
  });

  it('is sent again one time only', async () => {
    refusal = { status: 403, code: 'HR_CODE_REQUIRED' };
    const answer = api.post('/payroll/runs/r1/pay', {});
    await settled();
    expect(useHrDoor.getState()).toMatchObject({ needsCode: true, access: { state: 'OPEN' } });
    setDoor(later, true);
    await expect(answer).rejects.toMatchObject({ response: { status: 403 } });
    expect(sent).toHaveLength(2);
    expect(useHrDoor.getState().needsCode).toBe(false);
  });

  it('does not go on when no code was typed here', async () => {
    refusal = { status: 403, code: 'HR_CODE_REQUIRED' };
    const answer = api.post('/payroll/runs/r1/pay', {});
    await settled();
    setDoor(open);
    setDoor(later);
    await settled();
    expect(sent).toHaveLength(1);
    giveUpCodeSteps();
    await expect(answer).rejects.toThrow('This step was not done, because no code was typed.');
    expect(sent).toHaveLength(1);
  });

  it('ends when the door turns out not to apply', async () => {
    refusal = { status: 403, code: 'HR_CODE_REQUIRED' };
    const answer = expect(api.post('/payroll/runs/r1/pay', {})).rejects.toThrow('This is not done yet. Do it again.');
    await settled();
    setDoor({ applies: false });
    await answer;
    expect(sent).toHaveLength(1);
  });

  it('waits too when it asked for a file, whose refusal comes as a file', async () => {
    refusal = { status: 403, code: 'HR_CODE_REQUIRED', asFile: true };
    const answer = api.post('/employees/e1/documents/d1/open', {}, { responseType: 'blob' });
    await vi.waitFor(() => expect(useHrDoor.getState().needsCode).toBe(true));
    refusal = null;
    setDoor(later, true);
    await answer;
    expect(lines()).toEqual(['post /employees/e1/documents/d1/open', 'post /employees/e1/documents/d1/open']);
    expect(sent[1].responseType).toBe('blob');
  });

  it('ends when somebody leaves the HR pages, and nothing is sent', async () => {
    refusal = { status: 403, code: 'HR_CODE_REQUIRED' };
    const answer = expect(api.post('/employees', {})).rejects.toThrow('This step was not done, because no code was typed.');
    await settled();
    leave();
    await answer;
    expect(sent).toHaveLength(1);
    expect(useHrDoor.getState().access).toBeNull();
  });
});

describe('a request the door refuses', () => {
  it.each([['HR_SIGN_IN_AGAIN', 'SIGN_IN_AGAIN'], ['HR_TWO_STEP_REQUIRED', 'TWO_STEP_REQUIRED'], ['HR_NEEDS_OWN_PASSWORD', 'OWN_PASSWORD_REQUIRED'], ['HR_NEEDS_NEW_TWO_STEP', 'NEW_TWO_STEP_REQUIRED'], ['HR_NEEDS_EMAIL', 'EMAIL_REQUIRED'], ['HR_NEEDS_OTHER_SIGN_IN', 'OTHER_SIGN_IN_REQUIRED'], ['HR_WEBSITE_ONLY', 'WEBSITE_ONLY']])('does not wait after %s, which no code can help', async (code, state) => {
    refusal = { status: 403, code };
    await expect(api.get('/employees')).rejects.toMatchObject({ response: { status: 403 } });
    expect(stateOfDoor()).toBe(state);
    expect(sent).toHaveLength(1);
  });

  it('is sent again when the door opened while it was on its way', async () => {
    let refuseLate = () => {};
    api.defaults.adapter = (config) => (sent.length ? server(config) : new Promise((_resolve, reject) => {
      sent.push(config);
      refuseLate = () => reject(Object.assign(new Error(), { isAxiosError: true, config, response: { status: 403, data: { error: { code: 'HR_SIGN_IN_AGAIN' } }, headers: {}, config } }));
    }));
    const answer = api.get('/employees');
    await settled();
    setDoor({ state: 'SIGN_IN_AGAIN' });
    setDoor({ state: 'OPEN' });
    refuseLate();
    await answer;
    expect(stateOfDoor()).toBe('OPEN');
    expect(sent).toHaveLength(2);
  });
});

describe('what is not the door', () => {
  it('a refusal about somebody else on the page of the roles', async () => {
    refusal = { status: 409, code: 'HR_NEEDS_OWN_PASSWORD' };
    await expect(api.post('/hr-roles/u2/give')).rejects.toMatchObject({ response: { status: 409 } });
    expect(stateOfDoor()).toBe('OPEN');
  });

  it('an address outside HR, the address of the door itself, and any page outside HR', async () => {
    refusal = { status: 403, code: 'HR_CODE_REQUIRED' };
    await expect(api.get('/products')).rejects.toBeTruthy();
    await expect(api.post('/auth/hr-access/confirm', {})).rejects.toBeTruthy();
    leave();
    await expect(api.get('/employees')).rejects.toBeTruthy();
    expect(useHrDoor.getState().access).toBeNull();
    expect(sent).toHaveLength(3);
  });

  it("a file that cannot be read: the page gets the server's sentence", async () => {
    refusal = { status: 503, code: 'DOCUMENT_NOT_READ', asFile: true };
    const err = await api.post('/employees/e1/documents/d1/open', {}, { responseType: 'blob' }).catch((error: unknown) => error);
    expect(getApiErrorMessage(err, 'x')).toBe('Refused: DOCUMENT_NOT_READ');
    expect(stateOfDoor()).toBe('OPEN');
  });

  it('a right the person does not have', async () => {
    refusal = { status: 403, code: 'OWN_RECORD' };
    await expect(api.patch('/employees/e1', {})).rejects.toBeTruthy();
    expect(stateOfDoor()).toBe('OPEN');
  });
});
