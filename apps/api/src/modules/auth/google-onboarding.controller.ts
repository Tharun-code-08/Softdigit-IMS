import { BadRequestException, Body, Controller, Get, Post, Query, Req, Res, UseGuards } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { Throttle } from '@nestjs/throttler';
import type { Request, Response } from 'express';
import { randomBytes, randomUUID } from 'crypto';
import { Public } from '../../common/decorators/public.decorator';
import { SystemAccess } from '../../common/decorators/system-access.decorator';
import { CSRF_COOKIE_NAME, CsrfGuard } from '../../common/guards/csrf.guard';
import { GoogleIdentityService, hashOAuthValue } from './google-identity.service';
import { appNameOf, GoogleOnboardingService, HANDOFF_MS } from './google-onboarding.service';
import { sharedCookieDomain } from './shared-cookie-domain';
import { flowErrorCode } from './google-flow-errors';
import { PrismaService } from '../../prisma/prisma.service';
import { DEFAULT_REFRESH_EXPIRES, sessionCookieMaxAgeMs } from '../../common/auth/session-cookie';
import { OneTapDto, OnboardingLinkDto, SignupIntentDto } from './dto/google-onboarding.dto';
import { appReturnUrl, sendAppReturnPage } from './google-app-return.page';

const COOKIE = 'google_onboarding';
const NONCE_COOKIE = 'google_one_tap';
/** A landing-page One Tap waiting for the app's domain (shared by both hosts, 2 minutes). */
const HANDOFF_COOKIE = 'google_handoff';
const PATH = '/api/v1/auth/onboarding';

@Public()
@SystemAccess('Google sign-in and sign-up: resolves the Google identity to a user before any tenant context exists')
@Throttle({ auth: { ttl: 60_000, limit: 10 } })
@Controller('auth/onboarding')
export class GoogleOnboardingController {
  constructor(private readonly onboarding: GoogleOnboardingService, private readonly google: GoogleIdentityService,
    private readonly config: ConfigService, private readonly prisma: PrismaService) {}

  private secure() { return this.config.get('NODE_ENV') === 'production'; }
  private cookieOptions(maxAge = 60 * 60_000) { return { httpOnly: true, secure: this.secure(), sameSite: 'lax' as const, path: PATH, maxAge }; }
  private session(req: Request): string | undefined { return req.cookies?.[COOKIE]; }
  private ctx(req: Request) { return { ip: req.ip, userAgent: req.headers['user-agent'] ?? null }; }

  /**
   * What the sign-in page can offer. Also sets the CSRF cookie and a fresh One Tap nonce:
   * the nonce goes to Google Identity Services and comes back inside the credential.
   */
  @Get('configuration')
  configuration(@Res({ passthrough: true }) res: Response) {
    res.setHeader('Cache-Control', 'no-store');
    // A same-site double-submit token protects start as well as subsequent mutations.
    res.cookie(CSRF_COOKIE_NAME, randomUUID(), { secure: this.secure(), sameSite: 'lax', path: '/', maxAge: 60 * 60_000 });
    let oneTap: { clientId: string; nonce: string } | null = null;
    try {
      const nonce = randomBytes(32).toString('base64url');
      oneTap = { clientId: this.google.oneTapClientId(), nonce };
      res.cookie(NONCE_COOKIE, nonce, this.cookieOptions(10 * 60_000));
    } catch { oneTap = null; }
    try { this.google.settings(); return { available: true, oneTap }; } catch {
      return { available: Boolean(oneTap), oneTap, message: oneTap ? undefined : 'Google sign-in needs administrator configuration. Your existing password sign-in is still available.' };
    }
  }

  @Post('intent') @UseGuards(CsrfGuard)
  async start(@Body() dto: SignupIntentDto, @Res({ passthrough: true }) res: Response) {
    const result = await this.onboarding.start(dto);
    res.cookie(COOKIE, result.session, this.cookieOptions());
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
      res.cookie(COOKIE, begun.session, this.cookieOptions(10 * 60_000));
      return res.redirect(begun.authorizationUrl);
    } catch {
      return sendAppReturnPage(res, 400, { title: 'This sign-in link has expired', message: 'Go back to the app and tap Continue with Google again.', appUrl: null });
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
        res.clearCookie(COOKIE, { ...this.cookieOptions(), maxAge: undefined });
        return res.redirect(destination + '&google=linked');
      }
      const rotated = randomBytes(32).toString('base64url');
      await this.prisma.signupIntent.update({ where: { id: before.id }, data: { sessionHash: hashOAuthValue(rotated) } });
      res.cookie(COOKIE, rotated, this.cookieOptions());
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
    res.clearCookie(COOKIE, { ...this.cookieOptions(), maxAge: undefined });
    try {
      const next = await this.onboarding.callback(this.session(req), state, code, error);
      // Connecting Google to a signed-in phone account (A11): linked here, nothing to exchange.
      if (next === 'linked') return sendAppReturnPage(res, 200, { title: 'Google connected', message: 'Going back to the SoftdigitIMS app…', appUrl: appReturnUrl(back, { linked: '1' }) });
      const appCode = await this.onboarding.issueAppCode(started.id);
      return sendAppReturnPage(res, 200, { title: 'Signed in with Google', message: `Going back to the ${appNameOf(back)}…`, appUrl: appReturnUrl(back, { code: appCode }) });
    } catch (failure) {
      const reason = error === 'access_denied' ? 'cancelled' : flowErrorCode(failure) ?? 'invalid-callback';
      return sendAppReturnPage(res, 200, { title: reason === 'cancelled' ? 'Google sign-in cancelled' : 'Google sign-in did not finish', message: `Go back to the ${appNameOf(back)} to try again or sign in another way.`, appUrl: appReturnUrl(back, { error: reason }) });
    }
  }

  /** One Tap or the Google button posted a credential. */
  @Post('one-tap') @UseGuards(CsrfGuard)
  async oneTap(@Req() req: Request, @Body() dto: OneTapDto, @Res({ passthrough: true }) res: Response) {
    res.setHeader('Cache-Control', 'no-store');
    const nonce = req.cookies?.[NONCE_COOKIE] as string | undefined;
    res.clearCookie(NONCE_COOKIE, { ...this.cookieOptions(), maxAge: undefined });
    if (dto.handoff && dto.purpose !== 'login' && !dto.loginOnly) throw new BadRequestException('Only sign-in can continue on the app.');
    const result = await this.onboarding.oneTap(nonce, dto);
    if (dto.handoff) {
      // The landing page is another host than the app, so a cookie for this host would not
      // reach the app. Keep the sign-in for the app's domain to claim (POST /claim).
      res.cookie(HANDOFF_COOKIE, result.session, this.handoffCookieOptions(req, HANDOFF_MS));
      return { handoff: true };
    }
    res.cookie(COOKIE, result.session, this.cookieOptions());
    if (result.next !== 'finish') return { next: result.next };
    return this.writeSession(res, await this.onboarding.finish(result.session, this.ctx(req)));
  }

  /** The app's domain picks up a sign-in that One Tap resolved on the landing page. */
  @Post('claim') @UseGuards(CsrfGuard)
  async claim(@Req() req: Request, @Res({ passthrough: true }) res: Response) {
    res.setHeader('Cache-Control', 'no-store');
    const code = req.cookies?.[HANDOFF_COOKIE] as string | undefined;
    res.clearCookie(HANDOFF_COOKIE, { ...this.handoffCookieOptions(req), maxAge: undefined });
    res.cookie(COOKIE, await this.onboarding.claimHandoff(code), this.cookieOptions());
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
    return this.writeSession(res, await this.onboarding.finish(this.session(req), this.ctx(req)));
  }

  /**
   * Writes the refresh and CSRF cookies for a new session, or passes an MFA challenge
   * through untouched (the page then verifies it with /auth/mfa/login/verify).
   */
  private writeSession(res: Response, result: Awaited<ReturnType<GoogleOnboardingService['finish']>>) {
    res.clearCookie(COOKIE, { ...this.cookieOptions(), maxAge: undefined });
    if (result.mfaRequired) return result;
    const configured = this.config.get<string>('AUTH_COOKIE_SAME_SITE')?.toLowerCase();
    const sameSite = configured === 'none' || configured === 'strict' || configured === 'lax' ? configured : this.secure() ? 'none' : 'lax';
    const options = { secure: sameSite === 'none' || this.secure(), sameSite, maxAge: sessionCookieMaxAgeMs(this.config.get<string>('JWT_REFRESH_EXPIRES', DEFAULT_REFRESH_EXPIRES)) } as const;
    res.cookie(this.config.get('REFRESH_COOKIE_NAME', 'session_id'), result.refreshCookieValue, { ...options, httpOnly: true, path: '/api/v1/auth', signed: Boolean(this.config.get<string>('COOKIE_SECRET')?.trim()) });
    res.cookie(CSRF_COOKIE_NAME, randomUUID(), { ...options, path: '/' });
    return { accessToken: result.accessToken, user: result.user };
  }

  @Post('cancel') @UseGuards(CsrfGuard)
  async cancel(@Req() req: Request, @Res({ passthrough: true }) res: Response) {
    const intent = await this.onboarding.intent(this.session(req));
    // Cancelling this browser flow never cancels an already paid subscription.
    await this.prisma.signupIntent.update({ where: { id: intent.id }, data: { ...(intent.status === 'SUBSCRIPTION_ACTIVE' ? {} : { status: 'CANCELLED' }), sessionHash: hashOAuthValue(randomBytes(32).toString('base64url')), pkceVerifier: null } });
    res.clearCookie(COOKIE, { ...this.cookieOptions(), maxAge: undefined });
    return { ok: true };
  }
}
