import { AxiosHeaders, type AxiosResponse, type InternalAxiosRequestConfig } from 'axios';
import axios from 'axios';
import { readBrowserCookie } from '@/lib/browser-cookies';
import { CSRF_COOKIE_NAME } from '@/lib/cookie-consent';
import { installDesktopAuth, isDesktopApp } from '@/platform/desktop';
import { doorCodeOf, tellsIdleTime, timesOpened, waitAtDoor } from '@/lib/hr-door';
import { idleMs } from '@/lib/idle-time';
import { onboardingPath } from '@/lib/onboarding-route';
import { useAuthStore, type AuthUser } from '@/store/authStore';
import { activeSupportSessionId } from '@/lib/support-session';
import { showResponseWarnings } from '@/lib/request-warnings';
import { workingShopHeader } from '@/lib/working-shop';

const CSRF_HEADER_NAME = 'x-csrf-token';

function apiBaseUrl(): string {
  const configured = import.meta.env.VITE_API_URL?.trim();
  if (!configured) {
    return '/api/v1';
  }
  const origin = configured.replace(/\/$/, '');
  return `${origin}/api/v1`;
}

function requestHadAuthorization(config: InternalAxiosRequestConfig | undefined): boolean {
  if (!config?.headers) return false;
  const h = config.headers;
  const v =
    typeof (h as { get?: (k: string) => unknown }).get === 'function'
      ? (h as { get: (k: string) => unknown }).get('Authorization')
      : (h as { Authorization?: string }).Authorization;
  return typeof v === 'string' && v.length > 0;
}

function isPublicAuthEndpoint(config: InternalAxiosRequestConfig | undefined): boolean {
  const path = `${config?.baseURL ?? ''}${config?.url ?? ''}`;
  return (
    path.includes('/auth/login') ||
    path.includes('/auth/refresh') ||
    path.includes('/auth/onboarding/') ||
    // Desktop app: the same routes after installDesktopAuth rewrites them.
    path.includes('/auth/mobile/login') ||
    path.includes('/auth/mobile/refresh') ||
    path.includes('/auth/mobile/mfa/login/verify')
  );
}

type AuthEnvelope = {
  data?: {
    accessToken?: string;
    user?: AuthUser;
  };
  accessToken?: string;
  user?: AuthUser;
};

export const api = axios.create({
  baseURL: apiBaseUrl(),
  withCredentials: true,
});

if (isDesktopApp()) {
  installDesktopAuth(api);
}

api.interceptors.request.use((config) => {
  const requestId =
    typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function'
      ? crypto.randomUUID()
      : `req-${Date.now()}-${Math.random().toString(36).slice(2, 10)}`;
  config.headers = AxiosHeaders.from(config.headers ?? {});
  config.headers.set('x-request-id', requestId);
  const supportSessionId = activeSupportSessionId();
  if (supportSessionId) config.headers.set('x-support-session-id', supportSessionId);
  // B6.1b: the working shop the person picked, so the API's defaults follow it too.
  const workingShop = workingShopHeader(useAuthStore.getState().user);
  if (workingShop) config.headers.set('x-shop-id', workingShop);
  const csrfToken = readBrowserCookie(CSRF_COOKIE_NAME);
  if (csrfToken) {
    config.headers.set(CSRF_HEADER_NAME, csrfToken);
  }
  if (tellsIdleTime(config.url)) {
    config.headers.set('x-idle-ms', String(idleMs()));
    (config as HrRequest).__hrSentAt = timesOpened();
  }
  return config;
});

/** What the door of the HR pages needs to know about a request it refuses (lib/hr-door). */
type HrRequest = InternalAxiosRequestConfig & { __hrSentAt?: number; __hrRepeat?: boolean; __isRetry?: boolean };

export function applyAccessToken(accessToken: string | null) {
  if (accessToken) {
    api.defaults.headers.common.Authorization = `Bearer ${accessToken}`;
    return;
  }
  delete api.defaults.headers.common.Authorization;
}

export function extractAuthPayload(payload: unknown): { accessToken: string; user: AuthUser } | null {
  const envelope = payload as AuthEnvelope;
  const data = envelope?.data ?? envelope;
  if (!data || typeof data.accessToken !== 'string' || !data.user) {
    return null;
  }
  return {
    accessToken: data.accessToken,
    user: data.user,
  };
}

function setRequestAuthorization(config: InternalAxiosRequestConfig | undefined, accessToken: string) {
  if (!config) return;
  const value = `Bearer ${accessToken}`;
  const headers = config.headers as
    | (InternalAxiosRequestConfig['headers'] & {
        set?: (key: string, value: string) => void;
        Authorization?: string;
      })
    | undefined;

  if (headers && typeof headers.set === 'function') {
    headers.set('Authorization', value);
    return;
  }

  config.headers = AxiosHeaders.from(config.headers ?? {});
  config.headers.set('Authorization', value);
}

function gatewayErrorMessage(status: number | undefined): string | undefined {
  if (status === 502) {
    return 'Backend API is unavailable (502). Start the API with npm run dev:api (listens on port 3000) and keep your Cloudflare tunnel running.';
  }
  if (status === 504) {
    return 'Request timed out (504). Email with PDF can take up to a minute—try again in a moment.';
  }
  return undefined;
}

// The refresh cookie rotates on every use, so concurrent callers (the startup
// bootstrap and any 401s) must share one refresh call; a second call with the
// old cookie would revoke the session.
let refreshInFlight: Promise<AxiosResponse> | null = null;

// The server gets the idle time with each refresh, for the idle timeout (B1.2).
export function refreshRequestOnce(): Promise<AxiosResponse> {
  if (!refreshInFlight) {
    refreshInFlight = api.post('/auth/refresh', { idleMs: idleMs() }).finally(() => {
      refreshInFlight = null;
    });
  }
  return refreshInFlight;
}

/** Control Center release 4: the API refuses every request into a workspace SoftDigit suspended with this code. */
export const WORKSPACE_SUSPENDED = 'WORKSPACE_SUSPENDED';
export const WORKSPACE_SUSPENDED_LOGIN = '/login?reason=workspace-suspended';

/** True when the API refused because the workspace is suspended (not an expired session). */
export function isWorkspaceSuspended(error: unknown): boolean {
  const failure = error as { response?: { status?: number; data?: { error?: { code?: string }; code?: string } } };
  const data = failure.response?.data;
  return failure.response?.status === 403 && (data?.error?.code ?? data?.code) === WORKSPACE_SUSPENDED;
}

/** Ends the local session and opens the sign-in page with the suspension notice. */
export function leaveSuspendedWorkspace(): void {
  applyAccessToken(null);
  useAuthStore.getState().clear();
  if (typeof window !== 'undefined' && window.location.pathname !== '/login') window.location.assign(WORKSPACE_SUSPENDED_LOGIN);
}

/** The refusal of a request for a file, which the browser hands over as a file too. */
async function readRefusal(file: Blob): Promise<unknown> {
  try {
    return JSON.parse(await file.text());
  } catch {
    return null;
  }
}

/** True when a refresh failed because the server rejected the session. */
export function isSessionRejected(error: unknown): boolean {
  const failure = error as { isAxiosError?: boolean; response?: { status?: number } };
  const status = failure.response?.status;
  return status === 401 || status === 403 || !failure.isAxiosError;
}

api.interceptors.response.use(
  (res) => {
    // Something went through with a warning (an expense over a budget set to warn): say so.
    showResponseWarnings(res.headers);
    return res;
  },
  async (error) => {
    const status = error.response?.status;
    const gatewayMsg = gatewayErrorMessage(status);
    if (gatewayMsg) {
      error.message = gatewayMsg;
    }
    const original = error.config as InternalAxiosRequestConfig & { __isRetry?: boolean };
    // The door below has to read its code, and the page its sentence, also when a file was asked for.
    if (tellsIdleTime(original?.url) && error.response?.data instanceof Blob) error.response.data = await readRefusal(error.response.data);

    // The API refuses everything but the onboarding routes until a user finishes
    // onboarding (about you, plan, or required two-step setup): send them there.
    const failure = error.response?.data?.error as { code?: string; details?: { stage?: string } } | undefined;
    const stagePath = status === 403 && failure?.code === 'ONBOARDING_INCOMPLETE' ? onboardingPath(failure.details?.stage) : null;
    if (stagePath) {
      const { user, setUser } = useAuthStore.getState();
      const stage = failure!.details!.stage as NonNullable<typeof user>['onboardingStage'];
      if (user && user.onboardingStage !== stage) setUser({ ...user, onboardingStage: stage });
      if (typeof window !== 'undefined' && window.location.pathname !== stagePath) {
        window.location.assign(stagePath);
      }
    }

    // A suspended workspace refuses every signed-in request: not an expired session, so say why on the sign-in page.
    // (A sign-in attempt itself gets the same code; the sign-in form shows the server's message.)
    if (isWorkspaceSuspended(error) && requestHadAuthorization(original) && !isPublicAuthEndpoint(original)) {
      leaveSuspendedWorkspace();
      return Promise.reject(error);
    }

    // The door of the HR pages: once it is open, or a code was typed, the same request goes out again, one time.
    const doorCode = doorCodeOf(error);
    if (doorCode && original) {
      const request = original as HrRequest;
      const mayGo = waitAtDoor(doorCode, { url: request.url, method: request.method, sentAt: request.__hrSentAt, isRepeat: request.__hrRepeat });
      if (mayGo) {
        try {
          await mayGo;
        } catch (why) {
          throw why ?? (doorCode === 'HR_CODE_REQUIRED' ? new Error('This step was not done, because no code was typed.') : error);
        }
        request.__hrRepeat = true;
        // The sign-in may have been renewed while it waited.
        request.__isRetry = false;
        const { accessToken } = useAuthStore.getState();
        if (accessToken) setRequestAuthorization(request, accessToken);
        return api.request(request);
      }
    }

    if (status === 401 && !original?.__isRetry && requestHadAuthorization(original) && !isPublicAuthEndpoint(original)) {
      original.__isRetry = true;
      try {
        const refreshed = extractAuthPayload((await refreshRequestOnce()).data);
        if (!refreshed) throw new Error('Unexpected refresh response');
        applyAccessToken(refreshed.accessToken);
        useAuthStore.getState().setSession(refreshed.accessToken, refreshed.user);
        setRequestAuthorization(original, refreshed.accessToken);
        return api.request(original);
      } catch (refreshError) {
        // Only a rejected refresh ends the session; a network error or a
        // gateway error during a deploy leaves the user signed in.
        if (isWorkspaceSuspended(refreshError)) {
          leaveSuspendedWorkspace();
        } else if (isSessionRejected(refreshError)) {
          // Signed out by the person while this was on its way: nothing has expired.
          if (!useAuthStore.getState().user) return Promise.reject(error);
          applyAccessToken(null);
          useAuthStore.getState().clear();
          const returnTo = window.location.pathname + window.location.search;
          window.location.href = '/login?reason=session-expired&returnTo=' + encodeURIComponent(returnTo);
        }
      }
    }
    return Promise.reject(error);
  },
);
