import axios, { AxiosError } from 'axios';
import { useSession } from './session';

export const api = axios.create({ baseURL: '/api/v1' });

api.interceptors.request.use((config) => {
  const token = useSession.getState().accessToken;
  if (token) config.headers.set('Authorization', `Bearer ${token}`);
  return config;
});

api.interceptors.response.use(
  (response) => response,
  (error: AxiosError) => {
    const status = error.response?.status;
    const isAuthCall = Boolean(error.config?.url?.startsWith('/auth/'));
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
