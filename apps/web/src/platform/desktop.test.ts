import axios, { type AxiosAdapter, type InternalAxiosRequestConfig } from 'axios';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

const keychain: { token: string | null } = { token: null };

const opened: string[] = [];
vi.mock('@tauri-apps/plugin-opener', () => ({
  openUrl: vi.fn(async (url: string) => {
    opened.push(url);
  }),
}));

vi.mock('@tauri-apps/api/core', () => ({
  invoke: vi.fn(async (command: string, args?: { token?: string }) => {
    if (command === 'refresh_token_get') return keychain.token;
    if (command === 'refresh_token_set') {
      keychain.token = args?.token ?? null;
      return null;
    }
    if (command === 'refresh_token_clear') {
      keychain.token = null;
      return null;
    }
    throw new Error(`unexpected command ${command}`);
  }),
}));

import { installDesktopAuth, installDesktopShell, isDesktopApp, nativeAuthRoute, publicAppOrigin, routeDesktopLink } from './desktop';

type Reply = { status: number; data: unknown };

function clientWith(reply: (config: InternalAxiosRequestConfig) => Reply) {
  const seen: InternalAxiosRequestConfig[] = [];
  const adapter: AxiosAdapter = async (config) => {
    seen.push(config);
    const { status, data } = reply(config);
    const response = { status, data, headers: {}, config, statusText: String(status) };
    if (status >= 400) {
      throw Object.assign(new Error(`HTTP ${status}`), { isAxiosError: true, config, response });
    }
    return response;
  };
  const client = axios.create({ adapter });
  installDesktopAuth(client);
  return { client, seen };
}

function bodyOf(config: InternalAxiosRequestConfig) {
  return typeof config.data === 'string' ? JSON.parse(config.data) : config.data;
}

describe('desktop auth', () => {
  beforeEach(() => {
    keychain.token = null;
  });
  afterEach(() => {
    delete (window as { isTauri?: boolean }).isTauri;
  });

  it('detects the Tauri shell only when its globals are present', () => {
    expect(isDesktopApp()).toBe(false);
    (window as { isTauri?: boolean }).isTauri = true;
    expect(isDesktopApp()).toBe(true);
  });

  it('maps browser auth routes to the native-client routes', () => {
    expect(nativeAuthRoute('/auth/login')).toBe('/auth/mobile/login');
    expect(nativeAuthRoute('/auth/mfa/login/verify')).toBe('/auth/mobile/mfa/login/verify');
    expect(nativeAuthRoute('/auth/refresh?x=1')).toBe('/auth/mobile/refresh?x=1');
    expect(nativeAuthRoute('/auth/me')).toBeUndefined();
    expect(nativeAuthRoute('/products')).toBeUndefined();
  });

  it('stores the refresh token from login in the keychain and strips it from the payload', async () => {
    const { client, seen } = clientWith(() => ({
      status: 201,
      data: { success: true, data: { accessToken: 'a1', refreshToken: 'r1', user: { id: 'u1' } } },
    }));
    const res = await client.post('/auth/login', { email: 'e', password: 'p' });
    expect(seen[0].url).toBe('/auth/mobile/login');
    expect(keychain.token).toBe('r1');
    expect(res.data.data).toEqual({ accessToken: 'a1', user: { id: 'u1' } });
  });

  it('sends the stored token on refresh and rotates it', async () => {
    keychain.token = 'r1';
    const { client, seen } = clientWith(() => ({ status: 201, data: { data: { accessToken: 'a2', refreshToken: 'r2', user: { id: 'u1' } } } }));
    await client.post('/auth/refresh');
    expect(seen[0].url).toBe('/auth/mobile/refresh');
    expect(bodyOf(seen[0])).toEqual({ refreshToken: 'r1' });
    expect(keychain.token).toBe('r2');
  });

  it('fails a refresh with 401 without calling the API when nothing is stored', async () => {
    const { client, seen } = clientWith(() => ({ status: 201, data: {} }));
    await expect(client.post('/auth/refresh')).rejects.toMatchObject({ response: { status: 401 } });
    expect(seen).toHaveLength(0);
  });

  it('forgets the stored token when the server rejects the refresh', async () => {
    keychain.token = 'revoked';
    const { client } = clientWith(() => ({ status: 401, data: {} }));
    await expect(client.post('/auth/refresh')).rejects.toBeTruthy();
    expect(keychain.token).toBeNull();
  });

  it('revokes on logout and clears the keychain even if the server call fails', async () => {
    keychain.token = 'r1';
    const { client, seen } = clientWith(() => ({ status: 500, data: {} }));
    await expect(client.post('/auth/logout')).rejects.toBeTruthy();
    expect(seen[0].url).toBe('/auth/mobile/logout');
    expect(bodyOf(seen[0])).toEqual({ refreshToken: 'r1' });
    expect(keychain.token).toBeNull();
  });

  it('leaves other requests untouched', async () => {
    const { client, seen } = clientWith(() => ({ status: 200, data: { data: { refreshToken: 'not-auth' } } }));
    await client.get('/auth/me');
    expect(seen[0].url).toBe('/auth/me');
    // Only the rewritten auth routes may hand the keychain a token.
    expect(keychain.token).toBeNull();
  });
});

describe('desktop links', () => {
  const app = 'http://tauri.localhost';
  const route = (href: string, newWindow = false, download = false) =>
    routeDesktopLink(href, { appOrigin: app, newWindow, download });

  it('sends other sites, mail and phone links to the system', () => {
    expect(route('https://ewaybillgst.gov.in')).toEqual({ kind: 'external', url: 'https://ewaybillgst.gov.in/' });
    expect(route('mailto:support@example.com')).toEqual({ kind: 'external', url: 'mailto:support@example.com' });
    expect(route('tel:+911234567890')).toEqual({ kind: 'external', url: 'tel:+911234567890' });
  });

  it("opens the app's own pages in place, and leaves ordinary navigation alone", () => {
    expect(route('/terms', true)).toEqual({ kind: 'in-app', url: '/terms' });
    expect(route('http://tauri.localhost/supplier-portal/submit?rfq=1', true)).toEqual({
      kind: 'in-app',
      url: '/supplier-portal/submit?rfq=1',
    });
    expect(route('/dashboard')).toEqual({ kind: 'default' });
  });

  it('leaves downloads, blob/data URLs and empty hrefs to the WebView', () => {
    expect(route('https://api.example.com/file.pdf', false, true)).toEqual({ kind: 'default' });
    expect(route('blob:http://tauri.localhost/1234', true)).toEqual({ kind: 'default' });
    expect(route('data:text/plain,hi', true)).toEqual({ kind: 'default' });
    expect(route('')).toEqual({ kind: 'default' });
    expect(route('javascript:void(0)')).toEqual({ kind: 'default' });
  });

  it('intercepts clicks and window.open once installed', async () => {
    opened.length = 0;
    installDesktopShell();

    const external = document.createElement('a');
    external.href = 'https://services.gst.gov.in/services/searchhsn';
    external.target = '_blank';
    document.body.appendChild(external);
    const click = new MouseEvent('click', { bubbles: true, cancelable: true, button: 0 });
    external.dispatchEvent(click);
    expect(click.defaultPrevented).toBe(true);

    const download = document.createElement('a');
    download.href = 'blob:http://localhost/abc';
    download.download = 'report.csv';
    document.body.appendChild(download);
    const downloadClick = new MouseEvent('click', { bubbles: true, cancelable: true, button: 0 });
    download.addEventListener('click', (e) => e.preventDefault()); // keep jsdom from navigating
    download.dispatchEvent(downloadClick);

    expect(window.open('https://example.com/portal', '_blank')).toBeNull();
    await vi.waitFor(() => expect(opened).toEqual(['https://services.gst.gov.in/services/searchhsn', 'https://example.com/portal']));
  });

  it('hands out the hosted app address for shared links only inside the desktop app', () => {
    expect(publicAppOrigin()).toBe(window.location.origin);
    (window as { isTauri?: boolean }).isTauri = true;
    expect(publicAppOrigin()).toBe('https://app.softdigitconsulting.com');
  });
});
