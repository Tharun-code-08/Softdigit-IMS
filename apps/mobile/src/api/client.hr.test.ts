import { AxiosError, type AxiosAdapter, type InternalAxiosRequestConfig } from 'axios';
import { beforeEach, describe, expect, it, vi } from 'vitest';

const mocks = vi.hoisted(() => ({
  saveSession: vi.fn(async () => undefined),
  clearLocalSession: vi.fn(async () => undefined),
  readAllAnew: vi.fn(),
}));

vi.mock('expo-constants', () => ({ default: { expoConfig: { extra: { apiUrl: 'https://api.example.test' } } } }));
vi.mock('@/lib/secure-storage', () => ({ saveSession: mocks.saveSession, clearSession: async () => undefined }));
// Joined to the real ones in lib/session-start.test.ts.
vi.mock('@/lib/session-cleanup', () => ({
  clearLocalSession: mocks.clearLocalSession,
  readAllAnew: mocks.readAllAnew,
  moveToCompany: async (_user: unknown, open: () => void) => {
    open();
    return true;
  },
}));
vi.mock('@/lib/auth/client-identity', () => ({ clientIdentityHeaders: async () => ({ 'X-Client': 'mobile-app' }) }));

import { api, refreshSessionOnce, setHrAsker, setHrCodeHandler, setStepUpHandler } from './client';
import { describeError } from '@/lib/errors';
import { askForHrCode, hrCodeTaken, useHrCodeAsked } from '@/lib/hr/hr-code';
import { keptToHrApp } from '@/lib/hr/who';
import { forgetDoor, setDoor, useHrDoor } from '@/lib/hr/hr-door';
import { useAccessStore } from '@/store/accessStore';
import { useAuthStore, type AuthUser } from '@/store/authStore';

const hr: AuthUser = { id: 'u1', email: 'u@example.test', name: 'U', role: 'STAFF', isHr: true, shopId: null, permissions: ['employee:write'], companyId: 'A' };
type Answer = { status: number; data?: unknown };
type Sent = { url: string; stepUp?: string; auth?: string; cache?: string };
const refusal = (code: string, status = 403): Answer => ({ status, data: { success: false, error: { code, message: `Refused: ${code}` } } });
/** As the answer to a request for a file. */
const inBytes = ({ status, data }: Answer): Answer => ({ status, data: new TextEncoder().encode(JSON.stringify(data)).buffer });
const OK: Answer = { status: 200, data: { success: true, data: { ok: true } } };
const renewed = (user: AuthUser): Answer => ({ status: 200, data: { data: { accessToken: 'a2', refreshToken: 'r2', user } } });

/** Answers the requests one after another; the last answer stands for all that follow. */
function serve(...answers: Answer[]) {
  const sent: Sent[] = [];
  const adapter: AxiosAdapter = async (config: InternalAxiosRequestConfig) => {
    sent.push({ url: config.url ?? '', stepUp: config.headers?.['X-Step-Up'] as string | undefined, auth: config.headers?.Authorization as string | undefined, cache: config.headers?.['Cache-Control'] as string | undefined });
    const answer = answers[Math.min(sent.length, answers.length) - 1];
    const response = { data: answer.data, status: answer.status, statusText: '', headers: {}, config };
    if (answer.status < 300) return response;
    throw new AxiosError('Refused', 'ERR_BAD_REQUEST', config, null, response);
  };
  api.defaults.adapter = adapter;
  return sent;
}
const state = () => useHrDoor.getState().access?.state;

beforeEach(() => {
  mocks.saveSession.mockClear();
  mocks.clearLocalSession.mockClear();
  useAuthStore.getState().setSession('access', 'refresh', hr);
  useAccessStore.setState({ staffCompanyId: null, readOnlySince: null, signedOutReason: null });
  forgetDoor();
  setDoor({ applies: true, state: 'OPEN', codeUntil: null, twoStep: null });
  setHrCodeHandler(null);
  setHrAsker(null);
  setStepUpHandler(async () => null);
});

it('asks with every request that no answer is kept on the way', async () => {
  const sent = serve(OK);
  await api.get('/employees/e1');
  await api.get('/products');
  expect(sent.map(({ cache }) => cache)).toEqual(['no-store', 'no-store']);
});

describe('a login the server keeps out of a page', () => {
  it('is an ordinary refusal for somebody who works for HR, alone or beside a role', async () => {
    for (const role of ['STAFF', 'SALES']) {
      useAuthStore.getState().setSession('access', 'refresh', { ...hr, role });
      serve(refusal('STAFF_NOT_ALLOWED'));
      await expect(api.get('/shops')).rejects.toMatchObject({ response: { status: 403 } });
      // Joins the renewal that the refusal may have started, which is refused too.
      await refreshSessionOnce().catch(() => undefined);
      expect(useAccessStore.getState().staffCompanyId).toBeNull();
      expect(keptToHrApp(useAuthStore.getState().user, useAccessStore.getState().staffCompanyId)).toBe(false);
    }
    expect(mocks.clearLocalSession).not.toHaveBeenCalled();
  });

  it('asks who the person is now, when the role is another than this phone knows', async () => {
    useAuthStore.getState().setSession('access', 'refresh', { ...hr, role: 'SALES' });
    const sent = serve(refusal('STAFF_NOT_ALLOWED'), renewed(hr));
    await expect(api.get('/products')).rejects.toBeTruthy();
    await vi.waitFor(() => expect(useAuthStore.getState().user?.role).toBe('STAFF'));
    expect(sent.map((s) => s.url)).toEqual(['/products', '/auth/mobile/refresh']);
  });

  it('asks it too when even what is open to everybody in HR is refused', async () => {
    const { isHr: _isHr, ...staff } = hr;
    serve(refusal('STAFF_NOT_ALLOWED'), renewed(staff));
    await expect(api.get('/me/config')).rejects.toBeTruthy();
    await vi.waitFor(() => expect(keptToHrApp(useAuthStore.getState().user, null)).toBe(true));
  });

  it('does not ask it for a page that is simply not for HR', async () => {
    const sent = serve(refusal('STAFF_NOT_ALLOWED'));
    await expect(api.get('/shops')).rejects.toBeTruthy();
    await new Promise((resolve) => setTimeout(resolve, 10));
    expect(sent).toHaveLength(1);
  });

  it('is noted for everybody else, for the screen that names the HR app', async () => {
    useAuthStore.getState().setSession('access', 'refresh', { ...hr, role: 'SALES', isHr: undefined });
    serve(refusal('STAFF_NOT_ALLOWED'));
    await expect(api.get('/shops')).rejects.toBeTruthy();
    expect(useAccessStore.getState().staffCompanyId).toBe('A');
  });

  it('keeps the HR mark when the sign-in is renewed, and drops it when the server does', async () => {
    serve({ status: 200, data: { data: { accessToken: 'a2', refreshToken: 'r2', user: hr } } });
    await refreshSessionOnce();
    expect(useAuthStore.getState().user?.isHr).toBe(true);
    expect(mocks.saveSession).toHaveBeenCalledWith('a2', 'r2', expect.stringContaining('"isHr":true'));

    const { isHr: _isHr, ...staff } = hr;
    serve({ status: 200, data: { data: { accessToken: 'a3', refreshToken: 'r3', user: staff } } });
    await refreshSessionOnce();
    expect(useAuthStore.getState().user?.isHr).toBeUndefined();
  });
});

describe('a request that finds HR closed', () => {
  it.each([
    ['HR_SIGN_IN_AGAIN', 'SIGN_IN_AGAIN'],
    ['HR_NEEDS_OTHER_SIGN_IN', 'OTHER_SIGN_IN_REQUIRED'],
    ['HR_TWO_STEP_REQUIRED', 'TWO_STEP_REQUIRED'],
    ['HR_NEEDS_OWN_PASSWORD', 'OWN_PASSWORD_REQUIRED'],
    ['HR_NEEDS_NEW_TWO_STEP', 'NEW_TWO_STEP_REQUIRED'],
    ['HR_NEEDS_EMAIL', 'EMAIL_REQUIRED'],
    ['HR_WEBSITE_ONLY', 'WEBSITE_ONLY'],
  ])('closes the pages and gets the refusal: %s', async (code, closed) => {
    const sent = serve(refusal(code));
    await expect(api.get('/hr-approvals/counts')).rejects.toMatchObject({ response: { status: 403 } });
    expect(state()).toBe(closed);
    expect(sent).toHaveLength(1);
  });

  it('closes them also when it asked for a file', async () => {
    const bytes = new TextEncoder().encode(JSON.stringify(refusal('HR_SIGN_IN_AGAIN').data)).buffer;
    serve({ status: 403, data: bytes });
    await expect(api.get('/payroll/runs/r1/file', { responseType: 'arraybuffer' })).rejects.toBeTruthy();
    expect(state()).toBe('SIGN_IN_AGAIN');
  });

  it('closes nothing for another refusal, or words about somebody else', async () => {
    for (const answer of [refusal('OWN_RECORD'), refusal('HR_NEEDS_OWN_PASSWORD', 409)]) {
      serve(answer);
      await expect(api.get('/employees/e1')).rejects.toBeTruthy();
      expect(state()).toBe('OPEN');
    }
  });

  it('is not believed when HR was opened, or left for another workspace, while it was on its way', async () => {
    api.defaults.adapter = async (config) => {
      useAuthStore.getState().setSession('access', 'refresh', { ...hr, companyId: 'B' });
      const response = { ...refusal('HR_SIGN_IN_AGAIN'), statusText: '', headers: {}, config };
      throw new AxiosError('Refused', 'ERR_BAD_REQUEST', config, null, response as never);
    };
    await expect(api.get('/employees')).rejects.toBeTruthy();
    expect(useHrDoor.getState().access).toBeNull();
  });
});

it('asks again who the person is when they may do less than this phone knows, once for all that is refused', async () => {
  const ask = vi.fn(async () => undefined);
  setHrAsker(ask);
  const { isHr: _isHr, ...sales } = { ...hr, role: 'SALES' };
  useAuthStore.getState().setSession('access', 'refresh', { ...sales, isHr: true });
  setDoor({ applies: true, state: 'OPEN', can: { changePeople: true } });
  const sent = serve(refusal('PEOPLE_READ_ONLY'), renewed(sales));
  await expect(api.get('/hr-leave/requests')).rejects.toMatchObject({ response: { status: 403 } });
  await vi.waitFor(() => expect(ask).toHaveBeenCalledTimes(1));
  expect(useAuthStore.getState().user?.isHr).toBeUndefined();
  expect(sent.map(({ url }) => url)).toEqual(['/hr-leave/requests', '/auth/mobile/refresh']);

  const again = serve(refusal('FORBIDDEN'));
  await expect(api.get('/employees')).rejects.toBeTruthy();
  expect(again).toHaveLength(1);
  expect(ask).toHaveBeenCalledTimes(1);
});

describe('a step that needs a fresh code', () => {
  const pay = () => api.post('/payroll/runs/r1/pay', {});

  it('gets the words of the server while nothing asks for the code', async () => {
    const sent = serve(refusal('HR_CODE_REQUIRED'));
    const error = await pay().catch((why: unknown) => why);
    expect(describeError(error)).toMatchObject({ code: 'HR_CODE_REQUIRED', message: 'Refused: HR_CODE_REQUIRED' });
    expect(sent).toHaveLength(1);
    expect(state()).toBe('OPEN');
  });

  it('is sent once more after the code, with the sign-in of that moment', async () => {
    setHrCodeHandler(async () => {
      useAuthStore.getState().setSession('newer', 'refresh', hr);
      return true;
    });
    const sent = serve(refusal('HR_CODE_REQUIRED'), OK);
    expect((await pay()).status).toBe(200);
    expect(sent.map((s) => s.auth)).toEqual(['Bearer access', 'Bearer newer']);
  });

  it('is not sent again a third time, nor when the person gives up', async () => {
    const asked = vi.fn(async () => true);
    setHrCodeHandler(asked);
    const sent = serve(refusal('HR_CODE_REQUIRED'));
    await expect(pay()).rejects.toBeTruthy();
    expect(sent).toHaveLength(2);
    expect(asked).toHaveBeenCalledTimes(1);

    for (const handler of [async () => false, async () => Promise.reject(new Error('closed'))]) {
      setHrCodeHandler(handler);
      const again = serve(refusal('HR_CODE_REQUIRED'));
      const error = await pay().catch((why: unknown) => why);
      expect(describeError(error)).toMatchObject({ status: 403, code: 'HR_CODE_REQUIRED', message: 'This step was not done, because no code was typed.' });
      expect(again).toHaveLength(1);
    }
  });

  it('asks who it is, then for the code, and once more who it is when the code took long', async () => {
    let passes = 0;
    setStepUpHandler(async () => `pass-${(passes += 1)}`);
    setHrCodeHandler(async () => true);
    const sent = serve(refusal('STEP_UP_REQUIRED'), refusal('HR_CODE_REQUIRED'), refusal('STEP_UP_REQUIRED'), OK);
    expect((await pay()).status).toBe(200);
    expect(sent.map((s) => s.stepUp)).toEqual([undefined, 'pass-1', 'pass-1', 'pass-2']);
  });

  it('asks both for a file too, whose refusals are bytes', async () => {
    setStepUpHandler(async () => 'pass');
    setHrCodeHandler(async () => true);
    const sent = serve(inBytes(refusal('STEP_UP_REQUIRED')), inBytes(refusal('HR_CODE_REQUIRED')), OK);
    expect((await api.post('/employees/e1/documents/d1/open', {}, { responseType: 'arraybuffer' })).status).toBe(200);
    expect(sent.map((s) => s.stepUp)).toEqual([undefined, 'pass', 'pass']);
  });

  it('is typed once for all that wait, and for one that was on its way by then', async () => {
    setHrCodeHandler(askForHrCode);
    let release: () => void = () => undefined;
    const released = new Promise<void>((resolve) => {
      release = resolve;
    });
    const tried = new Map<string, number>();
    api.defaults.adapter = async (config) => {
      const url = config.url ?? '';
      const turn = (tried.get(url) ?? 0) + 1;
      tried.set(url, turn);
      if (url === '/late' && turn === 1) await released;
      const answer = turn === 1 ? refusal('HR_CODE_REQUIRED') : OK;
      const response = { data: answer.data, status: answer.status, statusText: '', headers: {}, config };
      if (turn > 1) return response;
      throw new AxiosError('Refused', 'ERR_BAD_REQUEST', config, null, response);
    };

    const all = Promise.all(['/one', '/two', '/late'].map((url) => api.post(url, {})));
    await vi.waitFor(() => expect(tried.size).toBe(3));
    await vi.waitFor(() => expect(useHrCodeAsked.getState().asked).toBe(true));
    hrCodeTaken();
    release();
    expect((await all).map(({ status }) => status)).toEqual([200, 200, 200]);
    expect(useHrCodeAsked.getState().asked).toBe(false);
  });
});
