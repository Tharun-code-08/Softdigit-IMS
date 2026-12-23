import type { ExecutionContext, HttpException } from '@nestjs/common';
import type { ConfigService } from '@nestjs/config';
import { AppVersionGuard } from './app-version.guard';

const HR_APP = { 'x-client': 'hr-app', 'x-device-id': 'device-12345678' };

function ask(headers: Record<string, string>, opts: { min?: string; path?: string; type?: string } = {}) {
  const guard = new AppVersionGuard({ get: () => ('min' in opts ? opts.min : '1.2.0') } as unknown as ConfigService);
  const context = {
    getType: () => opts.type ?? 'http',
    switchToHttp: () => ({ getRequest: () => ({ headers, path: opts.path ?? '/api/v1/auth/mobile/refresh' }) }),
  } as unknown as ExecutionContext;
  try {
    return guard.canActivate(context);
  } catch (error) {
    return { status: (error as HttpException).getStatus(), ...((error as HttpException).getResponse() as object) };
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

  it('never touches the website, the desktop app or the other phone app', () => {
    const version = { 'x-app-version': '0.0.1' };
    expect(ask({ ...HR_APP, ...version, 'x-client': 'mobile-app' })).toBe(true);
    expect(ask({ ...HR_APP, ...version, origin: 'https://app.example.com' })).toBe(true);
    expect(ask({ ...HR_APP, ...version, referer: 'https://app.example.com/hr' })).toBe(true);
    expect(ask(version)).toBe(true);
  });

  it('passes anything that is not HTTP', () => {
    expect(ask({ ...HR_APP, 'x-app-version': '0.0.1' }, { type: 'ws' })).toBe(true);
  });
});
