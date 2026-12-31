import type { ExecutionContext, HttpException } from '@nestjs/common';
import type { ConfigService } from '@nestjs/config';
import type { MinVersions, PlatformReleasesService } from '../../modules/platform-notifications/platform-releases.service';
import { AppVersionGuard } from './app-version.guard';

const HR_APP = { 'x-client': 'hr-app', 'x-device-id': 'device-12345678' };
const PHONE_APP = { 'x-client': 'mobile-app', 'x-device-id': 'device-12345678' };
const NO_MINIMUM: MinVersions = { android: null, ios: null, desktop: null };

const phoneRules = (min: Partial<MinVersions>) =>
  ({ phoneRules: async () => ({ min: { ...NO_MINIMUM, ...min }, switches: {} }) }) as unknown as PlatformReleasesService;

const context = (headers: Record<string, string>, opts: { path?: string; type?: string } = {}) =>
  ({
    getType: () => opts.type ?? 'http',
    switchToHttp: () => ({ getRequest: () => ({ headers, path: opts.path ?? '/api/v1/auth/mobile/login' }) }),
  }) as unknown as ExecutionContext;

const refusal = (error: unknown) => ({ status: (error as HttpException).getStatus(), ...((error as HttpException).getResponse() as object) });

/** The HR app and everyone else: answered at once. */
function ask(headers: Record<string, string>, opts: { min?: string; path?: string; type?: string } = {}) {
  const guard = new AppVersionGuard({ get: () => ('min' in opts ? opts.min : '1.2.0') } as unknown as ConfigService, phoneRules({ android: '9.0.0', ios: '9.0.0' }));
  try {
    return guard.canActivate(context(headers, opts));
  } catch (error) {
    return refusal(error);
  }
}

/** The other phone app, whose minimum is read from the platform settings. */
async function askPhone(headers: Record<string, string>, min: Partial<MinVersions>, path?: string) {
  const guard = new AppVersionGuard({ get: () => '9.0.0' } as unknown as ConfigService, phoneRules(min));
  try {
    return await guard.canActivate(context({ ...PHONE_APP, ...headers }, { path }));
  } catch (error) {
    return refusal(error);
  }
}

describe('AppVersionGuard', () => {
  it('tells an HR app that is too old which version it needs', () => {
    expect(ask({ ...HR_APP, 'x-app-version': '1.1.9' })).toMatchObject({ status: 426, statusCode: 426, code: 'APP_TOO_OLD', details: { minVersion: '1.2.0' } });
  });

  it('serves the minimum and everything newer', () => {
    for (const version of ['1.2.0', '1.2.1', '1.10.0', '2.0.0']) expect(ask({ ...HR_APP, 'x-app-version': version })).toBe(true);
  });

  it('refuses nothing without the setting, without the header, or with a version that cannot be read', () => {
    for (const min of [undefined, '', 'soon']) expect(ask({ ...HR_APP, 'x-app-version': '0.0.1' }, { min })).toBe(true);
    expect(ask(HR_APP)).toBe(true);
    for (const version of ['', '1.1', 'dev']) expect(ask({ ...HR_APP, 'x-app-version': version })).toBe(true);
  });

  it('never stands in the way of signing out', () => {
    const old = { ...HR_APP, 'x-app-version': '0.0.1' };
    for (const path of ['/api/v1/auth/mobile/logout', '/api/v1/auth/logout', '/api/v1/auth/mobile/logout/']) expect(ask(old, { path })).toBe(true);
    for (const path of ['/api/v1/auth/mobile/login', '/api/v1/auth/mobile/logout-later', '/api/v1/hr-app/start']) expect(ask(old, { path })).toMatchObject({ code: 'APP_TOO_OLD' });
  });

  it('never touches the website or the desktop app', () => {
    const version = { 'x-app-version': '0.0.1' };
    expect(ask({ ...HR_APP, ...version, origin: 'https://app.example.com' })).toBe(true);
    expect(ask({ ...PHONE_APP, ...version, origin: 'https://app.example.com' })).toBe(true);
    expect(ask({ ...HR_APP, ...version, referer: 'https://app.example.com/hr' })).toBe(true);
    expect(ask(version)).toBe(true);
  });

  it('passes anything that is not HTTP', () => {
    expect(ask({ ...HR_APP, 'x-app-version': '0.0.1' }, { type: 'ws' })).toBe(true);
  });

  it('tells a phone app below the minimum of its platform which version it needs', async () => {
    const min = { android: '1.2.0', ios: '3.0.0' };
    expect(await askPhone({ 'x-app-version': '1.1.9+40' }, min)).toMatchObject({ status: 426, code: 'APP_TOO_OLD', details: { minVersion: '1.2.0' } });
    expect(await askPhone({ 'x-app-version': '1.2.0+41' }, min)).toBe(true);
    expect(await askPhone({ 'x-app-version': '1.2.0', 'x-app-platform': 'ios' }, min)).toMatchObject({ details: { minVersion: '3.0.0' } });
    expect(await askPhone({ 'x-app-version': '1.2.0', 'user-agent': 'App/1 CFNetwork/1410 Darwin/22.4.0' }, min)).toMatchObject({ details: { minVersion: '3.0.0' } });
    expect(await askPhone({ 'x-app-version': '1.2.0', 'user-agent': 'okhttp/4.12.0' }, min)).toBe(true);
  });

  it('counts a phone build with no readable version as too old, only when a minimum is set', async () => {
    for (const headers of [{}, { 'x-app-version': 'dev' }, { 'x-app-version': '1.1' }] as Record<string, string>[]) {
      expect(await askPhone(headers, { android: '1.0.0' })).toMatchObject({ code: 'APP_TOO_OLD' });
      expect(await askPhone(headers, {})).toBe(true);
      expect(await askPhone(headers, { ios: '1.0.0' })).toBe(true);
    }
  });

  it('lets an old phone app sign out, renew its sign-in for that, and ask for the minimum version', async () => {
    const min = { android: '1.2.0' };
    for (const path of ['/api/v1/auth/mobile/logout', '/api/v1/auth/mobile/refresh', '/api/v1/auth/mobile/refresh/', '/api/v1/app/minimum-version', '/api/v1/app/minimum-version/'])
      expect(await askPhone({}, min, path)).toBe(true);
    for (const path of ['/api/v1/auth/mobile/login', '/api/v1/auth/mobile/refresh-x', '/api/v1/app/minimum-version-x', '/api/v1/me/config']) expect(await askPhone({}, min, path)).toMatchObject({ code: 'APP_TOO_OLD' });
  });

  it('still refuses an old HR app when it renews its sign-in', () => {
    expect(ask({ ...HR_APP, 'x-app-version': '0.0.1' }, { path: '/api/v1/auth/mobile/refresh' })).toMatchObject({ code: 'APP_TOO_OLD' });
  });
});
