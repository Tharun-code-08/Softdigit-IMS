import 'reflect-metadata';
import { GUARDS_METADATA } from '@nestjs/common/constants';
import { ConfigService } from '@nestjs/config';
import { CsrfGuard } from '../../common/guards/csrf.guard';
import { GoogleOnboardingController } from './google-onboarding.controller';

describe('Onboarding endpoint security', () => {
  it.each(['start', 'oneTap', 'claim', 'link', 'confirmSignup', 'finish', 'cancel'])('requires CSRF for %s', method => {
    const handler = (GoogleOnboardingController.prototype as any)[method];
    expect(Reflect.getMetadata(GUARDS_METADATA, handler)).toContain(CsrfGuard);
  });
  it('reports missing Google configuration without creating identities or exposing secrets', () => {
    const controller = new GoogleOnboardingController({} as any, { settings: () => { throw new Error('private details'); }, oneTapClientId: () => { throw new Error('private details'); } } as any, new ConfigService({}), {} as any);
    const res = { setHeader: jest.fn(), cookie: jest.fn() };
    const response = controller.configuration(res as any);
    expect(response.available).toBe(false);
    expect(JSON.stringify(response)).not.toContain('private details');
    expect(res.cookie).toHaveBeenCalledWith('csrf_token', expect.any(String), expect.objectContaining({ sameSite: 'lax', path: '/' }));
  });
  it('offers One Tap with only a client ID, and keeps its nonce in an httpOnly cookie', () => {
    const controller = new GoogleOnboardingController({} as any, { settings: () => { throw new Error('no secret'); }, oneTapClientId: () => 'client.apps.googleusercontent.com' } as any, new ConfigService({}), {} as any);
    const res = { setHeader: jest.fn(), cookie: jest.fn() };
    const response = controller.configuration(res as any);
    expect(response.oneTap).toEqual({ clientId: 'client.apps.googleusercontent.com', nonce: expect.any(String) });
    expect(res.cookie).toHaveBeenCalledWith('google_one_tap', response.oneTap!.nonce, expect.objectContaining({ httpOnly: true, path: '/api/v1/auth/onboarding' }));
  });
});

describe('Landing page One Tap handoff', () => {
  const config = new ConfigService({ APP_BASE_URL: 'https://app.softdigitconsulting.com', NODE_ENV: 'production' });
  const res = () => ({ setHeader: jest.fn(), cookie: jest.fn(), clearCookie: jest.fn() });

  it('keeps the resolved sign-in for the app domain instead of continuing on the landing host', async () => {
    const onboarding = { oneTap: jest.fn().mockResolvedValue({ session: 'secret-session', next: 'finish' }), finish: jest.fn() };
    const controller = new GoogleOnboardingController(onboarding as any, {} as any, config, {} as any);
    const r = res();
    const body = await controller.oneTap({ cookies: { google_one_tap: 'nonce' }, hostname: 'softdigitconsulting.com', headers: {} } as any, { credential: 'x'.repeat(30), purpose: 'login', handoff: true } as any, r as any);
    expect(body).toEqual({ handoff: true });
    expect(onboarding.finish).not.toHaveBeenCalled();
    expect(r.cookie).toHaveBeenCalledTimes(1);
    // Over HTTPS the flow cookies carry the __Secure- prefix (ASVS V3.3.1).
    expect(r.cookie).toHaveBeenCalledWith('__Secure-google_handoff', 'secret-session', expect.objectContaining({ httpOnly: true, secure: true, domain: 'softdigitconsulting.com', maxAge: 120_000, path: '/api/v1/auth/onboarding' }));
  });

  it('refuses a handoff for sign-up or invitations', async () => {
    const onboarding = { oneTap: jest.fn() };
    const controller = new GoogleOnboardingController(onboarding as any, {} as any, config, {} as any);
    await expect(controller.oneTap({ cookies: { google_one_tap: 'nonce' }, hostname: 'softdigitconsulting.com', headers: {} } as any, { credential: 'x'.repeat(30), purpose: 'signup', handoff: true } as any, res() as any)).rejects.toThrow('Only sign-in');
    expect(onboarding.oneTap).not.toHaveBeenCalled();
  });

  it('the app domain claims it once: the shared cookie is cleared and the app gets its own session cookie', async () => {
    const onboarding = { claimHandoff: jest.fn().mockResolvedValue('fresh-session') };
    const controller = new GoogleOnboardingController(onboarding as any, {} as any, config, {} as any);
    const r = res();
    await expect(controller.claim({ cookies: { google_handoff: 'secret-session' }, hostname: 'app.softdigitconsulting.com' } as any, r as any)).resolves.toEqual({ ok: true });
    expect(onboarding.claimHandoff).toHaveBeenCalledWith('secret-session');
    // Both names are cleared: the prefixed one, and the plain one from before the prefix.
    expect(r.clearCookie).toHaveBeenCalledWith('__Secure-google_handoff', expect.objectContaining({ domain: 'softdigitconsulting.com' }));
    expect(r.clearCookie).toHaveBeenCalledWith('google_handoff', expect.objectContaining({ domain: 'softdigitconsulting.com' }));
    expect(r.cookie).toHaveBeenCalledWith('__Secure-google_onboarding', 'fresh-session', expect.not.objectContaining({ domain: expect.anything() }));
  });

  it('a prefixed handoff cookie wins over a plain-named one', async () => {
    const onboarding = { claimHandoff: jest.fn().mockResolvedValue('fresh-session') };
    const controller = new GoogleOnboardingController(onboarding as any, {} as any, config, {} as any);
    await controller.claim({ cookies: { google_handoff: 'planted', '__Secure-google_handoff': 'real' }, hostname: 'app.softdigitconsulting.com' } as any, res() as any);
    expect(onboarding.claimHandoff).toHaveBeenCalledWith('real');
  });
});
