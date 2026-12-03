import { BadRequestException, Body, Controller, Get, Optional, Post, Query, Req, Res, UseGuards } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { Throttle } from '@nestjs/throttler';
import type { Request, Response } from 'express';
import { randomBytes, randomUUID } from 'crypto';
import { Public } from '../../common/decorators/public.decorator';
import { SystemAccess } from '../../common/decorators/system-access.decorator';
import { CsrfGuard } from '../../common/guards/csrf.guard';
import { authCookieSecure, CSRF_COOKIE_BASE, GOOGLE_HANDOFF_COOKIE_BASE, GOOGLE_ONBOARDING_COOKIE_BASE, GOOGLE_ONE_TAP_COOKIE_BASE, hostCookieName, hostCookieNames, readFirstCookie, refreshCookieBase, secureCookieName, secureCookieNames } from '../../common/auth/auth-cookies';
import { GoogleIdentityService, hashOAuthValue } from './google-identity.service';
import { GoogleOnboardingService, HANDOFF_MS } from './google-onboarding.service';
import { sharedCookieDomain } from './shared-cookie-domain';
import { flowErrorCode } from './google-flow-errors';
import { PrismaService } from '../../prisma/prisma.service';
import { AuthService } from './auth.service';
import { DEFAULT_REFRESH_EXPIRES, sessionCookieMaxAgeMs } from '../../common/auth/session-cookie';
import { OneTapDto, OnboardingLinkDto, SignupIntentDto } from './dto/google-onboarding.dto';
import { appReturnUrl, sendAppReturnPage } from './google-app-return.page';

// Over HTTPS these are written as `__Secure-<name>` (ASVS V3.3.1, see auth-cookies.ts) and read under either name.
const COOKIE = GOOGLE_ONBOARDING_COOKIE_BASE;
const NONCE_COOKIE = GOOGLE_ONE_TAP_COOKIE_BASE;
/** A landing-page One Tap waiting for the app's domain (shared by both hosts, 2 minutes). */
const HANDOFF_COOKIE = GOOGLE_HANDOFF_COOKIE_BASE;
const PATH = '/api/v1/auth/onboarding';

@Public()
@SystemAccess('Google sign-in and sign-up: resolves the Google identity to a user before any tenant context exists')
@Throttle({ auth: { ttl: 60_000, limit: 10 } })
@Controller('auth/onboarding')
export class GoogleOnboardingController {
  constructor(private readonly onboarding: GoogleOnboardingService, private readonly google: GoogleIdentityService,
    private readonly config: ConfigService, private readonly prisma: PrismaService,
    @Optional() private readonly auth?: AuthService) {}

  private secure() { return authCookieSecure(this.config); }
  private cookieOptions(maxAge = 60 * 60_000) { return { httpOnly: true, secure: this.secure(), sameSite: 'lax' as const, path: PATH, maxAge }; }
  /** The name a flow cookie is written under now. */
  private name(base: string) { return secureCookieName(base, this.secure()); }
  /** Clears a flow cookie under both names (a prefixed name only over HTTPS, where it can exist). */
  private clear(res: Response, base: string, options: Record<string, unknown>) {
    for (const name of secureCookieNames(base)) {
      if (name.startsWith('__') && !options.secure) continue;
      res.clearCookie(name, { ...options, maxAge: undefined });
    }
  }
  private session(req: Request): string | undefined { return readFirstCookie(req, secureCookieNames(COOKIE)); }
  private ctx(req: Request) { return { ip: req.ip, userAgent: req.headers['user-agent'] ?? null }; }

  /**
   * What the sign-in page can offer. Also sets the CSRF cookie and a fresh One Tap nonce:
   * the nonce goes to Google Identity Services and comes back inside the credential.
   */
  @Get('configuration')
  configuration(@Res({ passthrough: true }) res: Response) {
    res.setHeader('Cache-Control', 'no-store');
    // A same-site double-submit token protects start as well as subsequent mutations.
    res.cookie(hostCookieName(CSRF_COOKIE_BASE, this.secure()), randomUUID(), { secure: this.secure(), sameSite: 'lax', path: '/', maxAge: 60 * 60_000 });
    let oneTap: { clientId: string; nonce: string } | null = null;
    try {
      const nonce = randomBytes(32).toString('base64url');
      oneTap = { clientId: this.google.oneTapClientId(), nonce };
      res.cookie(this.name(NONCE_COOKIE), nonce, this.cookieOptions(10 * 60_000));
    } catch { oneTap = null; }
    try { this.google.settings(); return { available: true, oneTap }; } catch {
      return { available: Boolean(oneTap), oneTap, message: oneTap ? undefined : 'Google sign-in needs administrator configuration. Your existing password sign-in is still available.' };
    }
  }

  @Post('intent') @UseGuards(CsrfGuard)
  async start(@Body() dto: SignupIntentDto, @Res({ passthrough: true }) res: Response) {
    const result = await this.onboarding.start(dto);
    res.cookie(this.name(COOKIE), result.session, this.cookieOptions());
    res.setHeader('Cache-Control', 'no-store');
    return { authorizationUrl: result.authorizationUrl };
  }

  /**
   * Phone app sign-in (mobile A8): the phone's secure browser tab opens this single-use link
   * (made by POST auth/mobile/google/start). It gives the tab its Google session and goes to Google.
   */
  @Get('app/begin')
  async appBegin(@Query('token') token: string | undefined, @Res() res: Response) {
    res.setHeader('Cache-Control', 'no-store');
    res.setHeader('Referrer-Policy', 'no-referrer');
    try {
      const begun = await this.onboarding.beginApp(token);
      res.cookie(this.name(COOKIE), begun.session, this.cookieOptions(10 * 60_000));
      return res.redirect(begun.authorizationUrl);
    } catch {
      return sendAppReturnPage(res, 400, { title: 'This sign-in link has expired', message: 'Go back to the SoftdigitIMS app and tap Continue with Google again.', appUrl: null });
    }
  }

  @Get('google/callback')
  async callback(@Req() req: Request, @Query('state') state: string, @Query('code') code: string | undefined, @Query('error') error: string | undefined, @Res() res: Response) {
    res.setHeader('Cache-Control', 'no-store');
    res.setHeader('Referrer-Policy', 'no-referrer');
    const started = await this.onboarding.intent(this.session(req)).catch(() => null);
    if (started?.appReturnUrl) return this.appCallback(req, res, started, state, code, error);
    const appUrl = this.google.settings().appUrl;
    let destination = appUrl + '/signup/google/continue';
    try {
      const session = this.session(req);
      const before = await this.onboarding.intent(session);
      if (before.purpose === 'LINK') destination = appUrl + '/settings?tab=profile';
      const next = await this.onboarding.callback(session, state, code, error);
      if (next === 'linked') {
        this.clear(res, COOKIE, this.cookieOptions());
        return res.redirect(destination + '&google=linked');
      }
      const rotated = randomBytes(32).toString('base64url');
      await this.prisma.signupIntent.update({ where: { id: before.id }, data: { sessionHash: hashOAuthValue(rotated) } });
      res.cookie(this.name(COOKIE), rotated, this.cookieOptions());
      return res.redirect(destination);
    } catch (failure) {
      const reason = error === 'access_denied' ? 'cancelled' : flowErrorCode(failure) ?? 'invalid-callback';
      return res.redirect(destination + (destination.includes('?') ? '&' : '?') + 'error=' + reason);
    }
  }

  /**
   * The end of a phone app Google round trip: the tab goes back to the app with a one-time code
   * (or the reason it failed). The tab's own session ends here; the phone finishes the sign-in.
   */
  private async appCallback(req: Request, res: Response, started: { id: string; appReturnUrl: string | null }, state: string, code: string | undefined, error: string | undefined) {
    const back = started.appReturnUrl!;
    this.clear(res, COOKIE, this.cookieOptions());
    try {
      const next = await this.onboarding.callback(this.session(req), state, code, error);
      // Connecting Google to a signed-in phone account (A11): linked here, nothing to exchange.
      if (next === 'linked') return sendAppReturnPage(res, 200, { title: 'Google connected', message: 'Going back to the SoftdigitIMS app…', appUrl: appReturnUrl(back, { linked: '1' }) });
      const appCode = await this.onboarding.issueAppCode(started.id);
      return sendAppReturnPage(res, 200, { title: 'Signed in with Google', message: 'Going back to the SoftdigitIMS app…', appUrl: appReturnUrl(back, { code: appCode }) });
    } catch (failure) {
      const reason = error === 'access_denied' ? 'cancelled' : flowErrorCode(failure) ?? 'invalid-callback';
      return sendAppReturnPage(res, 200, { title: reason === 'cancelled' ? 'Google sign-in cancelled' : 'Google sign-in did not finish', message: 'Go back to the SoftdigitIMS app to try again or sign in another way.', appUrl: appReturnUrl(back, { error: reason }) });
    }
  }

  /** One Tap or the Google button posted a credential. */
  @Post('one-tap') @UseGuards(CsrfGuard)
  async oneTap(@Req() req: Request, @Body() dto: OneTapDto, @Res({ passthrough: true }) res: Response) {
    res.setHeader('Cache-Control', 'no-store');
    const nonce = readFirstCookie(req, secureCookieNames(NONCE_COOKIE));
    this.clear(res, NONCE_COOKIE, this.cookieOptions());
    if (dto.handoff && dto.purpose !== 'login' && !dto.loginOnly) throw new BadRequestException('Only sign-in can continue on the app.');
    const result = await this.onboarding.oneTap(nonce, dto);
    if (dto.handoff) {
      // The landing page is another host than the app, so a cookie for this host would not
      // reach the app. Keep the sign-in for the app's domain to claim (POST /claim).
      res.cookie(this.name(HANDOFF_COOKIE), result.session, this.handoffCookieOptions(req, HANDOFF_MS));
      return { handoff: true };
    }
    res.cookie(this.name(COOKIE), result.session, this.cookieOptions());
    if (result.next !== 'finish') return { next: result.next };
    return this.writeSession(req, res, await this.onboarding.finish(result.session, this.ctx(req)));
  }

  /** The app's domain picks up a sign-in that One Tap resolved on the landing page. */
  @Post('claim') @UseGuards(CsrfGuard)
  async claim(@Req() req: Request, @Res({ passthrough: true }) res: Response) {
    res.setHeader('Cache-Control', 'no-store');
    const code = readFirstCookie(req, secureCookieNames(HANDOFF_COOKIE));
    this.clear(res, HANDOFF_COOKIE, this.handoffCookieOptions(req));
    res.cookie(this.name(COOKIE), await this.onboarding.claimHandoff(code), this.cookieOptions());
    return { ok: true };
  }

  /**
   * The handoff cookie is set for the domain the landing page and the app share
   * (softdigitconsulting.com for app.softdigitconsulting.com), so the app's host receives it.
   * Host-only where there is no such domain (localhost: both pages are one host there).
   */
  private handoffCookieOptions(req: Request, maxAge?: number) {
    const domain = sharedCookieDomain(this.config.get<string>('APP_BASE_URL'), req.hostname);
    return { ...this.cookieOptions(maxAge), ...(domain ? { domain } : {}) };
  }

  @Get('session')
  async snapshot(@Req() req: Request, @Res({ passthrough: true }) res: Response) {
    res.setHeader('Cache-Control', 'no-store');
    return this.onboarding.snapshot(this.session(req));
  }

  @Post('link') @UseGuards(CsrfGuard)
  async link(@Req() req: Request, @Body() dto: OnboardingLinkDto) {
    await this.onboarding.link(this.session(req), dto.password, this.ctx(req)); return { ok: true };
  }

  /** LOGIN found no account and the person chose to create one with this Google account. */
  @Post('confirm-signup') @UseGuards(CsrfGuard)
  async confirmSignup(@Req() req: Request) {
    await this.onboarding.confirmSignup(this.session(req)); return { ok: true };
  }

  @Post('finish') @UseGuards(CsrfGuard)
  async finish(@Req() req: Request, @Res({ passthrough: true }) res: Response) {
    res.setHeader('Cache-Control', 'no-store');
    return this.writeSession(req, res, await this.onboarding.finish(this.session(req), this.ctx(req)));
  }

  /**
   * Writes the refresh and CSRF cookies for a new session, or passes an MFA challenge
   * through untouched (the page then verifies it with /auth/mfa/login/verify).
   */
  private async writeSession(req: Request, res: Response, result: Awaited<ReturnType<GoogleOnboardingService['finish']>>) {
    this.clear(res, COOKIE, this.cookieOptions());
    if (result.mfaRequired) return result;
    const configured = this.config.get<string>('AUTH_COOKIE_SAME_SITE')?.toLowerCase();
    const sameSite = configured === 'none' || configured === 'strict' || configured === 'lax' ? configured : this.secure() ? 'none' : 'lax';
    const secure = authCookieSecure(this.config, sameSite);
    const options = { secure, sameSite, maxAge: sessionCookieMaxAgeMs(this.config.get<string>('JWT_REFRESH_EXPIRES', DEFAULT_REFRESH_EXPIRES)) } as const;
    // As AuthController.writeSignInCookies: a session this browser still held ends here (ASVS V7.2.4).
    await this.auth?.revokeReplacedSession(readFirstCookie(req, secureCookieNames(refreshCookieBase(this.config))), result.refreshCookieValue);
    const refreshName = secureCookieName(refreshCookieBase(this.config), secure);
    const csrfName = hostCookieName(CSRF_COOKIE_BASE, secure);
    res.cookie(refreshName, result.refreshCookieValue, { ...options, httpOnly: true, path: '/api/v1/auth', signed: Boolean(this.config.get<string>('COOKIE_SECRET')?.trim()) });
    res.cookie(csrfName, randomUUID(), { ...options, path: '/' });
    // The plain-named cookies from before the prefix go, as in AuthController.writeAuthCookies.
    for (const name of secureCookieNames(refreshCookieBase(this.config)).filter((n) => n !== refreshName)) res.clearCookie(name, { ...options, httpOnly: true, path: '/api/v1/auth', maxAge: undefined });
    for (const name of hostCookieNames(CSRF_COOKIE_BASE).filter((n) => n !== csrfName)) res.clearCookie(name, { ...options, path: '/', maxAge: undefined });
    return { accessToken: result.accessToken, user: result.user };
  }

  @Post('cancel') @UseGuards(CsrfGuard)
  async cancel(@Req() req: Request, @Res({ passthrough: true }) res: Response) {
    const intent = await this.onboarding.intent(this.session(req));
    // Cancelling this browser flow never cancels an already paid subscription.
    await this.prisma.signupIntent.update({ where: { id: intent.id }, data: { ...(intent.status === 'SUBSCRIPTION_ACTIVE' ? {} : { status: 'CANCELLED' }), sessionHash: hashOAuthValue(randomBytes(32).toString('base64url')), pkceVerifier: null } });
    this.clear(res, COOKIE, this.cookieOptions());
    return { ok: true };
  }
}
