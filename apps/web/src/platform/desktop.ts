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
  '/auth/workspaces/switch': '/auth/mobile/workspaces/switch',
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

  // These need the stored refresh token (switching rotates it, like a refresh).
  if (mapped.startsWith('/auth/mobile/refresh') || mapped.startsWith('/auth/mobile/logout') || mapped.startsWith('/auth/mobile/workspaces/switch')) {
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

/* ------------------------------------------------------------------------ */
/* Links and new windows                                                    */
/* ------------------------------------------------------------------------ */

/**
 * The Tauri window has no tabs, and the WebView drops requests for a new window
 * and for mailto:/tel: navigations. Inside the desktop app:
 *   - http(s) links to another site, and mailto:/tel:, open in the system
 *     browser, mail app or dialer (tauri-plugin-opener);
 *   - links to the app's own pages that asked for a new tab open in place;
 *   - downloads (<a download>) and blob:/data: links are left to the WebView.
 */
export type LinkRoute = { kind: 'external'; url: string } | { kind: 'in-app'; url: string } | { kind: 'default' };

export function routeDesktopLink(
  href: string | null | undefined,
  options: { appOrigin: string; newWindow: boolean; download?: boolean },
): LinkRoute {
  if (!href || options.download) return { kind: 'default' };
  let url: URL;
  try {
    url = new URL(href, options.appOrigin);
  } catch {
    return { kind: 'default' };
  }
  if (url.protocol === 'mailto:' || url.protocol === 'tel:') return { kind: 'external', url: url.href };
  if (url.protocol !== 'http:' && url.protocol !== 'https:') return { kind: 'default' };
  if (url.origin !== options.appOrigin) return { kind: 'external', url: url.href };
  return options.newWindow ? { kind: 'in-app', url: url.pathname + url.search + url.hash } : { kind: 'default' };
}

export async function openExternal(url: string): Promise<void> {
  const { openUrl } = await import('@tauri-apps/plugin-opener');
  await openUrl(url);
}

function followRoute(route: LinkRoute): boolean {
  if (route.kind === 'external') {
    void openExternal(route.url).catch((error) => console.error('Could not open link outside the app', error));
    return true;
  }
  if (route.kind === 'in-app') {
    window.location.assign(route.url);
    return true;
  }
  return false;
}

let shellInstalled = false;

export function installDesktopShell(): void {
  if (shellInstalled || typeof window === 'undefined') return;
  shellInstalled = true;

  document.addEventListener(
    'click',
    (event) => {
      if (event.defaultPrevented || event.button !== 0) return;
      const anchor = (event.target as Element | null)?.closest?.('a[href]') as HTMLAnchorElement | null;
      if (!anchor) return;
      const route = routeDesktopLink(anchor.getAttribute('href'), {
        appOrigin: window.location.origin,
        newWindow: anchor.target === '_blank' || event.ctrlKey || event.metaKey || event.shiftKey,
        download: anchor.hasAttribute('download'),
      });
      if (route.kind !== 'default') {
        event.preventDefault();
        followRoute(route);
      }
    },
    true,
  );

  const nativeOpen = window.open.bind(window);
  window.open = ((url?: string | URL, target?: string, features?: string) => {
    const href = url === undefined ? '' : String(url);
    if (!href || href === 'about:blank') return nativeOpen(url, target, features);
    const route = routeDesktopLink(href, { appOrigin: window.location.origin, newWindow: true });
    return followRoute(route) ? null : nativeOpen(url, target, features);
  }) as typeof window.open;
}

/** Origin of the hosted web app, for links people share outside the app. */
export function publicAppOrigin(): string {
  if (isDesktopApp()) {
    return (import.meta.env.VITE_APP_URL?.trim() || 'https://app.softdigitconsulting.com').replace(/\/$/, '');
  }
  return window.location.origin.replace(/\/$/, '');
}
