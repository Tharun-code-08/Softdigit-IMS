import type { AxiosInstance, AxiosResponse, InternalAxiosRequestConfig } from 'axios';

/**
 * Desktop (Tauri) support for the web client.
 *
 * Inside the Tauri shell the page runs on http://tauri.localhost (Windows) or
 * tauri://localhost (macOS/Linux), a different site from the API, so the httpOnly
 * refresh cookie the browser flow relies on is not dependable (WebKit drops
 * third-party cookies). The desktop app therefore uses the same native-client
 * routes as the Expo app (`/auth/mobile/*`): the refresh token travels in the
 * JSON body and is kept in the OS keychain through the Rust side, never in
 * localStorage. Pages keep calling the browser routes; the interceptors below
 * translate them, so no page needs to know which shell it runs in.
 */

type TauriWindow = Window & { isTauri?: boolean; __TAURI_INTERNALS__?: unknown };

export function isDesktopApp(): boolean {
  if (typeof window === 'undefined') return false;
  const w = window as TauriWindow;
  return Boolean(w.isTauri || w.__TAURI_INTERNALS__);
}

async function invokeCommand<T>(command: string, args?: Record<string, unknown>): Promise<T> {
  const { invoke } = await import('@tauri-apps/api/core');
  return invoke<T>(command, args);
}

export async function readStoredRefreshToken(): Promise<string | null> {
  try {
    return (await invokeCommand<string | null>('refresh_token_get')) ?? null;
  } catch {
    return null;
  }
}

export async function storeRefreshToken(token: string): Promise<void> {
  await invokeCommand('refresh_token_set', { token });
}

export async function clearStoredRefreshToken(): Promise<void> {
  try {
    await invokeCommand('refresh_token_clear');
  } catch {
    // Nothing stored, or the keychain is unavailable: the session is gone either way.
  }
}

/** Browser auth route → native-client route that returns tokens in the body. */
const NATIVE_AUTH_ROUTES: Record<string, string> = {
  '/auth/login': '/auth/mobile/login',
  '/auth/mfa/login/verify': '/auth/mobile/mfa/login/verify',
  '/auth/refresh': '/auth/mobile/refresh',
  '/auth/logout': '/auth/mobile/logout',
};

export function nativeAuthRoute(url: string | undefined): string | undefined {
  if (!url) return undefined;
  const [path, query] = url.split('?');
  const mapped = NATIVE_AUTH_ROUTES[path];
  if (!mapped) return undefined;
  return query ? `${mapped}?${query}` : mapped;
}

type DesktopConfig = InternalAxiosRequestConfig & { __desktopAuth?: boolean; __desktopLogout?: boolean };

/** Rejection shaped like a 401 so callers treat it as a rejected session. */
function noStoredSession(config: InternalAxiosRequestConfig) {
  return Promise.reject(
    Object.assign(new Error('No stored desktop session'), {
      isAxiosError: true,
      config,
      response: { status: 401, data: null, headers: {}, config, statusText: 'Unauthorized' },
    }),
  );
}

async function rewriteRequest(config: InternalAxiosRequestConfig): Promise<InternalAxiosRequestConfig> {
  const mapped = nativeAuthRoute(config.url);
  if (!mapped) return config;
  config.url = mapped;
  (config as DesktopConfig).__desktopAuth = true;

  if (mapped.startsWith('/auth/mobile/refresh') || mapped.startsWith('/auth/mobile/logout')) {
    const refreshToken = await readStoredRefreshToken();
    if (!refreshToken) {
      if (mapped.startsWith('/auth/mobile/logout')) {
        // Nothing to revoke server-side; just make sure the keychain is clean.
        await clearStoredRefreshToken();
      }
      return noStoredSession(config) as never;
    }
    const body = typeof config.data === 'object' && config.data !== null ? config.data : {};
    config.data = { ...body, refreshToken };
    (config as DesktopConfig).__desktopLogout = mapped.startsWith('/auth/mobile/logout');
  }
  return config;
}

/** Move a refresh token out of an auth response into the keychain. */
async function captureRefreshToken(response: AxiosResponse): Promise<AxiosResponse> {
  const config = response.config as DesktopConfig;
  if (!config.__desktopAuth) return response;
  if (config.__desktopLogout) {
    await clearStoredRefreshToken();
    return response;
  }
  const envelope = response.data as { data?: Record<string, unknown> } & Record<string, unknown>;
  const holder = (envelope?.data && typeof envelope.data === 'object' ? envelope.data : envelope) as
    | Record<string, unknown>
    | undefined;
  const token = holder?.refreshToken;
  if (typeof token === 'string' && token.length > 0) {
    await storeRefreshToken(token);
    delete holder!.refreshToken;
  }
  return response;
}

async function onAuthError(error: unknown): Promise<never> {
  const failure = error as { config?: DesktopConfig; response?: { status?: number } };
  const url = failure.config?.url ?? '';
  const status = failure.response?.status;
  // A logout attempt ends the local session regardless of the server answer;
  // a refresh the server rejects means the stored token is dead.
  if (failure.config?.__desktopLogout || (url.startsWith('/auth/mobile/refresh') && (status === 401 || status === 403))) {
    await clearStoredRefreshToken();
  }
  return Promise.reject(error);
}

export function installDesktopAuth(client: AxiosInstance): void {
  client.interceptors.request.use(rewriteRequest);
  client.interceptors.response.use(captureRefreshToken, onAuthError);
}
