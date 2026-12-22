import axios, { AxiosError, type InternalAxiosRequestConfig } from 'axios';
import { CSRF_HEADER, csrfToken, renewSession, type RenewableConfig } from './renew';
import { useSession } from './session';
import { STEP_UP_HEADER, STEP_UP_REQUIRED, useStepUp } from './step-up';

export const api = axios.create({ baseURL: '/api/v1' });

api.interceptors.request.use((config) => {
  const token = useSession.getState().accessToken;
  if (token) config.headers.set('Authorization', `Bearer ${token}`);
  // A step-up pass still good for this sign-in goes with every request; only the changes that need one read it.
  const pass = useStepUp.getState().current(token);
  if (pass) config.headers.set(STEP_UP_HEADER, pass);
  // The two calls that act on the sign-in cookie must show they come from this app.
  if (config.url === '/auth/refresh' || config.url === '/auth/logout') {
    const csrf = csrfToken();
    if (csrf) config.headers.set(CSRF_HEADER, csrf);
  }
  return config;
});

api.interceptors.response.use(
  (response) => response,
  async (error: AxiosError) => {
    const status = error.response?.status;
    // A money or account change needs a fresh code: ask for it, then send the same request once more.
    const config = error.config as (InternalAxiosRequestConfig & { stepUpRetried?: boolean }) | undefined;
    if (status === 403 && config && !config.stepUpRetried && (error.response?.data as { error?: { code?: string } } | undefined)?.error?.code === STEP_UP_REQUIRED) {
      const pass = await useStepUp.getState().request();
      config.stepUpRetried = true;
      config.headers.set(STEP_UP_HEADER, pass.token);
      return api.request(config);
    }
    const isAuthCall = Boolean(error.config?.url?.startsWith('/auth/'));
    // The access token ran out: renew the sign-in and send the same request once more.
    if (status === 401 && !isAuthCall && config && !(config as RenewableConfig).renewed) {
      const refused = String(config.headers.Authorization ?? '').replace(/^Bearer /, '');
      if (refused && (await renewSession(api, refused))) {
        (config as RenewableConfig).renewed = true;
        return api.request(config);
      }
    }
    // Expired or revoked token: drop the session so the router sends the admin to login, which says why.
    if (status === 401 && !isAuthCall) useSession.getState().expire();
    // The account is on the allowlist but has no two-step verification: every platform route will refuse it.
    if (status === 403 && (error.response?.data as { error?: { code?: string } } | undefined)?.error?.code === 'PLATFORM_ADMIN_MFA_REQUIRED') {
      useSession.getState().requireMfa();
    }
    return Promise.reject(error);
  },
);

type Envelope<T> = { success?: boolean; data: T };

/** The API wraps every success body as `{ success, data, meta }`. */
export function unwrap<T>(body: Envelope<T> | T): T {
  if (body && typeof body === 'object' && 'data' in body && 'success' in body) {
    return (body as Envelope<T>).data;
  }
  return body as T;
}

export type ApiErrorInfo = { status: number | null; code: string | null; message: string; details: unknown };

/** Status, code and details from the API's error envelope, for callers that branch on them. */
export function apiErrorInfo(error: unknown): ApiErrorInfo {
  const status = axios.isAxiosError(error) ? (error.response?.status ?? null) : null;
  const body = axios.isAxiosError(error)
    ? (error.response?.data as { error?: { code?: string; details?: unknown } } | undefined)
    : undefined;
  return { status, code: body?.error?.code ?? null, message: errorMessage(error), details: body?.error?.details };
}

/** The API's error envelope is `{ success: false, error: { code, message, details } }`. */
export function errorMessage(error: unknown): string {
  // The admin closed the code dialog: say plainly that nothing happened.
  if (error instanceof Error && error.name === 'StepUpCancelled') return error.message;
  if (axios.isAxiosError(error)) {
    const body = error.response?.data as { error?: { message?: string } } | undefined;
    if (body?.error?.message) return body.error.message;
    if (!error.response) {
      return import.meta.env.DEV ? 'Cannot reach the API. Is it running on port 3000?' : 'Cannot reach the server. Check your connection and try again.';
    }
    if (error.response.status >= 500) return 'The server had a problem. Try again in a moment.';
    // Never show axios's own text ("Request failed with status code 403") or response bodies that are not our envelope.
    return error.response.status === 403 ? 'You do not have access to this.' : 'The request could not be completed.';
  }
  return import.meta.env.DEV && error instanceof Error ? error.message : 'Something went wrong. Try again.';
}
