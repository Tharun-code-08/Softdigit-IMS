import { isStepUpRequired } from '@/lib/auth/step-up-rules';
import axios, { type InternalAxiosRequestConfig } from 'axios';
import Constants from 'expo-constants';
import { useAuthStore, type AuthUser } from '@/store/authStore';
import { saveSession } from '@/lib/secure-storage';
import { clearLocalSession } from '@/lib/session-cleanup';
import { clientIdentityHeaders } from '@/lib/auth/client-identity';
import { accessStateFromError, signOutReason } from '@/lib/auth/access-state';
import { tooOldRefusal } from '@/lib/app-version';
import { useAppGateStore } from '@/store/appGateStore';
import { useAccessStore } from '@/store/accessStore';
import { currentAppLockHeader } from '@/store/lockStore';

export function getApiOrigin(): string {
  const configured =
    process.env.EXPO_PUBLIC_API_URL?.trim() ||
    (Constants.expoConfig?.extra as { apiUrl?: string } | undefined)?.apiUrl?.trim();
  if (!configured) return 'http://localhost:3000';
  if (!__DEV__ && configured.startsWith('http://')) {
    // Bearer and refresh tokens would travel in clear text.
    console.warn('EXPO_PUBLIC_API_URL is not HTTPS in a release build');
  }
  return configured.replace(/\/$/, '');
}

/** The website (EXPO_PUBLIC_WEB_URL, else the live app), for the pages the phone opens there. */
export function getWebOrigin(): string {
  const configured =
    process.env.EXPO_PUBLIC_WEB_URL?.trim() ||
    (Constants.expoConfig?.extra as { webUrl?: string } | undefined)?.webUrl?.trim();
  return (configured || 'https://app.softdigitconsulting.com').replace(/\/$/, '');
}

function apiBaseUrl(): string {
  return `${getApiOrigin()}/api/v1`;
}

type AuthEnvelope = {
  data?: { accessToken?: string; refreshToken?: string; user?: AuthUser };
  accessToken?: string;
  refreshToken?: string;
  user?: AuthUser;
};

export function extractMobileAuthPayload(
  payload: unknown,
): { accessToken: string; refreshToken: string; user: AuthUser } | null {
  const envelope = payload as AuthEnvelope;
  const data = envelope?.data ?? envelope;
  if (
    !data ||
    typeof data.accessToken !== 'string' ||
    typeof data.refreshToken !== 'string' ||
    !data.user
  ) {
    return null;
  }
  return {
    accessToken: data.accessToken,
    refreshToken: data.refreshToken,
    user: data.user,
  };
}

export function getApiBaseUrl(): string {
  return apiBaseUrl();
}

/** Quick check that the phone can reach the API host (no auth). */
export async function testApiConnection(): Promise<{ ok: boolean; message: string }> {
  const origin = getApiOrigin();
  try {
    const res = await axios.get(`${origin}/api/v1/health`, { timeout: 8000 });
    return { ok: res.status >= 200 && res.status < 400, message: `OK (${res.status}) — ${origin}` };
  } catch (err) {
    const ax = err as { message?: string; code?: string };
    return {
      ok: false,
      message: `${ax.code ?? 'ERROR'}: ${ax.message ?? 'failed'} — ${origin}`,
    };
  }
}

export const api = axios.create({
  baseURL: apiBaseUrl(),
  timeout: 30_000,
});

let refreshPromise: Promise<string | null> | null = null;

export function applyAccessToken(accessToken: string | null) {
  if (accessToken) {
    api.defaults.headers.common.Authorization = `Bearer ${accessToken}`;
    return;
  }
  delete api.defaults.headers.common.Authorization;
}

function requestHadAuthorization(config: InternalAxiosRequestConfig | undefined): boolean {
  const h = config?.headers;
  if (!h) return false;
  const auth = (h as { Authorization?: string }).Authorization;
  return typeof auth === 'string' && auth.length > 0;
}

function isPublicAuthEndpoint(config: InternalAxiosRequestConfig | undefined): boolean {
  const path = `${config?.baseURL ?? ''}${config?.url ?? ''}`;
  return (
    path.includes('/auth/mobile/login') ||
    path.includes('/auth/mobile/refresh') ||
    path.includes('/auth/mobile/mfa/login/verify')
  );
}

function setRequestAuthorization(config: InternalAxiosRequestConfig | undefined, accessToken: string) {
  if (!config) return;
  config.headers = config.headers ?? {};
  (config.headers as { Authorization?: string }).Authorization = `Bearer ${accessToken}`;
}

/** Waits before the same refresh token is sent again after a 409 (another use of it was still being handled). */
const REFRESH_CONFLICT_WAITS_MS = [300, 1_000];

/**
 * The refresh request. A 409 does not end the sign-in: the same token is sent again. A token whose
 * answer was lost is simply sent again by the next refresh, so nothing is kept for that here.
 */
async function postRefresh(refreshToken: string) {
  for (let attempt = 0; ; attempt += 1) {
    try {
      return await api.post('/auth/mobile/refresh', { refreshToken });
    } catch (error) {
      const response = (error as { response?: { status?: number; data?: unknown } }).response;
      if (response?.status !== 409 || attempt >= REFRESH_CONFLICT_WAITS_MS.length) {
        // When the server says why it ended the sign-in, the sign-in screen shows it.
        const reason = signOutReason(response?.status, response?.data);
        if (reason) useAccessStore.getState().setSignedOutReason(reason);
        throw error;
      }
      await new Promise((resolve) => setTimeout(resolve, REFRESH_CONFLICT_WAITS_MS[attempt]));
    }
  }
}

async function refreshAccessToken(): Promise<string | null> {
  const refreshToken = useAuthStore.getState().refreshToken;
  if (!refreshToken) return null;
  const res = await postRefresh(refreshToken);
  const refreshed = extractMobileAuthPayload(res.data);
  if (!refreshed) return null;
  applyAccessToken(refreshed.accessToken);
  useAuthStore.getState().setSession(refreshed.accessToken, refreshed.refreshToken, refreshed.user);
  await saveSession(
    refreshed.accessToken,
    refreshed.refreshToken,
    JSON.stringify(refreshed.user),
  );
  return refreshed.accessToken;
}

/**
 * The only way to refresh the session. Every caller (the 401 interceptor, app
 * startup) shares one in-flight request.
 *
 * This matters because refresh tokens rotate: the server accepts each one
 * once, and treats a second use as theft and revokes every session of the
 * user. Two refreshes racing with the same token therefore sign the user out
 * on all devices.
 *
 * Resolves to the new access token, or null when there is no refresh token or
 * the server answered without a session. Rejects with the HTTP/network error.
 */
export function refreshSessionOnce(): Promise<string | null> {
  if (!refreshPromise) {
    refreshPromise = refreshAccessToken().finally(() => {
      refreshPromise = null;
    });
  }
  return refreshPromise;
}

api.interceptors.request.use(async (config) => {
  const requestId = `req-${Date.now()}-${Math.random().toString(36).slice(2, 10)}`;
  config.headers = config.headers ?? {};
  const headers = config.headers as Record<string, string>;
  headers['x-request-id'] = requestId;
  // The phone-app identity on every request: the server binds the session to this device.
  Object.assign(headers, await clientIdentityHeaders());
  // Whether this phone locks itself; when it cannot, the server applies the idle sign-out (P2).
  headers['X-App-Lock'] = currentAppLockHeader();
  const token = useAuthStore.getState().accessToken;
  if (token) {
    headers.Authorization = `Bearer ${token}`;
  }
  return config;
});

/**
 * Step-up (mobile roadmap P10): a sensitive action the server answers with "confirm it's you" is
 * confirmed once (fingerprint / face / PIN, or a code) and retried with the pass. The handler is
 * set by lib/auth/step-up (kept out of this file to avoid an import cycle).
 */
let stepUpHandler: (() => Promise<string | null>) | null = null;
export function setStepUpHandler(handler: () => Promise<string | null>): void {
  stepUpHandler = handler;
}

/** Account-level refusals (no workspace, set-up pending, plan ended) handled app-wide. */
async function applyAccessState(status: number | undefined, body: unknown): Promise<void> {
  const state = accessStateFromError(status, body);
  if (!state) return;
  if (state.kind === 'read-only') {
    useAccessStore.getState().markReadOnly();
    return;
  }
  if (state.kind === 'staff-only') {
    const companyId = useAuthStore.getState().user?.companyId;
    if (companyId) useAccessStore.getState().markStaffOnly(companyId);
    return;
  }
  if (state.kind === 'onboarding') {
    const auth = useAuthStore.getState();
    if (!auth.user || auth.user.onboardingStage === state.stage) return;
    auth.setOnboardingStage(state.stage);
    const next = useAuthStore.getState();
    if (next.accessToken && next.refreshToken && next.user) {
      await saveSession(next.accessToken, next.refreshToken, JSON.stringify(next.user));
    }
    return;
  }
  // No workspace any more, or the workspace is suspended: nothing in the app can work, so sign out and say why.
  if (!useAuthStore.getState().accessToken) return;
  useAccessStore.getState().setSignedOutReason(state.message);
  applyAccessToken(null);
  await clearLocalSession();
}

api.interceptors.response.use(
  (res) => res,
  async (error) => {
    const status = error.response?.status;
    const original = error.config as InternalAxiosRequestConfig & { __isRetry?: boolean; __stepUpRetry?: boolean };
    // This build is too old: the update screen covers the app. The sign-in stays.
    const tooOld = tooOldRefusal(status, error.response?.data);
    if (tooOld) useAppGateStore.getState().refuse(tooOld.minimumVersion);
    await applyAccessState(status, error.response?.data).catch(() => undefined);

    if (original && !original.__stepUpRetry && stepUpHandler && isStepUpRequired(status, error.response?.data)) {
      original.__stepUpRetry = true;
      const pass = await stepUpHandler().catch(() => null);
      if (pass) {
        original.headers = original.headers ?? {};
        (original.headers as Record<string, string>)['X-Step-Up'] = pass;
        return api.request(original);
      }
    }

    if (
      status === 401 &&
      !original?.__isRetry &&
      requestHadAuthorization(original) &&
      !isPublicAuthEndpoint(original)
    ) {
      original.__isRetry = true;
      try {
        const newToken = await refreshSessionOnce();
        if (newToken) {
          setRequestAuthorization(original, newToken);
          return api.request(original);
        }
        // No refresh token, or the server answered without a session.
        applyAccessToken(null);
        await clearLocalSession();
      } catch (refreshError) {
        // Only a rejected refresh token signs the user out. Offline, a timeout
        // or a server error keeps the session so work can resume once the
        // connection is back (same rule as bootstrapSession).
        const refreshStatus = (refreshError as { response?: { status?: number } }).response?.status;
        if (refreshStatus === 401 || refreshStatus === 403) {
          applyAccessToken(null);
          await clearLocalSession();
        }
      }
    }
    return Promise.reject(error);
  },
);
