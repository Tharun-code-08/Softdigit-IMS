import { RequireStepUp } from '../../common/auth/step-up';
import { BadRequestException, Body, Controller, Delete, ForbiddenException, Get, Param, ParseUUIDPipe, Patch, Post, Put, Query, Req, Res, UploadedFile, UseGuards, UseInterceptors } from '@nestjs/common';
import { OnboardingStage } from '@prisma/client';
import { ConfigService } from '@nestjs/config';
import { ApiBearerAuth, ApiOperation, ApiResponse, ApiTags } from '@nestjs/swagger';
import { Throttle } from '@nestjs/throttler';
import { Response } from 'express';
import { RequestContextRequest } from '../../common/types/request-context';
import { randomUUID } from 'crypto';
import { CurrentUser } from '../../common/decorators/current-user.decorator';
import { Public } from '../../common/decorators/public.decorator';
import { AllowDuringOnboarding } from '../../common/decorators/onboarding-stage.decorator';
import { SystemAccess } from '../../common/decorators/system-access.decorator';
import { CSRF_COOKIE_NAME, CsrfGuard, NativeOrCsrfGuard, SameOriginGuard } from '../../common/guards/csrf.guard';
import { LoginLockoutService } from '../../common/guards/login-rate-limit.guard';
import { RequirePermission } from '../../common/decorators/require-permission.decorator';
import type { RequestUser } from '../../common/types/request-user';
import { avatarMulterOptions } from '../../common/upload/avatar-multer.options';
import { AuthService } from './auth.service';
import { DEFAULT_REFRESH_EXPIRES, sessionCookieMaxAgeMs } from '../../common/auth/session-cookie';
import { InviteService } from './invite.service';
import { GoogleOnboardingService } from './google-onboarding.service';
import { MfaService } from './mfa.service';
import { PasswordResetService } from './password-reset.service';
import { LoginDto } from './dto/login.dto';
import { MobileLogoutDto } from './dto/mobile-logout.dto';
import { MobileRefreshDto } from './dto/mobile-refresh.dto';
import { UpdateProfileDto } from './dto/update-profile.dto';
import { UpdatePasswordDto } from './dto/update-password.dto';
import { SessionPolicyDto } from './dto/session-policy.dto';
import { MobileSwitchWorkspaceDto, SwitchWorkspaceDto } from './dto/switch-workspace.dto';
import { parseIdleMs } from '../../common/auth/session-policy';
import { HR_APP_CLIENT, isPhoneApp, readNativeClient } from '../../common/auth/app-session';
import { assertAppCanGoOn } from '../../common/auth/onboarding-stage';
import { signInStep } from '../hr-app/hr-app-limits';
import { AllowHrAlone } from '../../common/decorators/allow-hr-alone.decorator';
import { AllowAfterLastDay } from '../../common/decorators/after-last-day.decorator';
import { AllowStaff } from '../../common/decorators/allow-staff.decorator';
import type { LoginContext } from './auth.service';
import { FileInterceptor } from '@nestjs/platform-express';
import { InviteTokenDto } from './dto/invite-token.dto';
import { InviteAcceptDto, MobileInviteAcceptDto, MobileInviteJoinDto, InviteJoinWithPasswordDto } from './dto/invite-accept.dto';
import { CompleteAppPasswordResetDto } from './dto/complete-app-password-reset.dto';
import { RequestPasswordResetDto } from './dto/request-password-reset.dto';
import { PasswordResetLinkTokenDto } from './dto/password-reset-link-token.dto';
import { CompletePasswordResetLinkDto } from './dto/complete-password-reset-link.dto';
import { CompletePasswordResetOtpDto } from './dto/complete-password-reset-otp.dto';
import { MfaEnrollVerifyDto } from './dto/mfa-enroll-verify.dto';
import { HrCodeDto, PhoneStartDto, PhoneVerifyDto } from './dto/phone-code.dto';
import { StaffJoinService } from './staff-join.service';
import { StaffInvitationJoinDto } from './dto/staff-invitation.dto';
import { PhoneSignInService } from './phone-sign-in.service';
import { DeviceTrustService } from './device-trust.service';
import { MobileSignupService } from './mobile-signup.service';
import { MobileSignupCodeDto, MobileSignupPhoneStartDto, MobileSignupPhoneVerifyDto, MobileSignupStartDto } from './dto/mobile-signup.dto';
import { MfaLoginVerifyDto } from './dto/mfa-login-verify.dto';
import { MobileGoogleExchangeDto, MobileGoogleLinkDto, MobileGoogleLinkStartDto, MobileGoogleStartDto, MobileGoogleTicketDto } from './dto/google-onboarding.dto';
import { MfaRemoveMethodDto, MfaSettingsVerifyDto } from './dto/mfa-settings-verify.dto';
import { MfaAppStartDto, MfaChannelDto, MfaLoginSendDto, MfaPhoneResendDto, MfaPhoneStartDto, MfaPhoneVerifyDto } from './dto/mfa-phone.dto';
import { holdsPermission } from '../../common/auth/permission-catalog';

const REFRESH_COOKIE_PATH = '/api/v1/auth';
const TRUSTED_MFA_COOKIE_NAME = 'remember_me';
const COOKIE_CONSENT_NAME = 'cookie_consent';

@ApiTags('auth')
@Controller('auth')
export class AuthController {
  constructor(
    private readonly auth: AuthService,
    private readonly invite: InviteService,
    private readonly mfa: MfaService,
    private readonly passwordReset: PasswordResetService,
    private readonly config: ConfigService,
    private readonly loginLockout: LoginLockoutService,
    private readonly googleOnboarding: GoogleOnboardingService,
    private readonly phoneSignIn: PhoneSignInService,
    private readonly deviceTrust: DeviceTrustService,
    private readonly mobileSignup: MobileSignupService,
    private readonly staffJoin: StaffJoinService,
  ) {}

  /** The phone's remembered-device token (mobile roadmap A5), if it sent one. */
  private deviceToken(req: { headers: Record<string, unknown> }): string | null {
    const raw = req.headers['x-device-token'];
    return typeof raw === 'string' && raw.length <= 200 ? raw : null;
  }

  /**
   * Tokens for a full sign-in. A phone app (X-Client with its name, and a device id) also gets
   * a device token, so this phone is remembered for later number sign-ins.
   */
  private async signedIn(result: { accessToken: string; refreshCookieValue: string; user: unknown }, ctx: LoginContext, req: { headers: Record<string, unknown> }) {
    const body = this.mobileAuthResponse(result, ctx);
    const userId = (result.user as { id?: string } | null)?.id;
    if (!isPhoneApp(ctx.client) || !ctx.deviceId || !userId) return body;
    const deviceToken = await this.deviceTrust.remember(userId, ctx.deviceId, ctx.deviceName, this.deviceToken(req));
    return { ...body, deviceToken };
  }

  private cookieName() {
    return this.config.get<string>('REFRESH_COOKIE_NAME', 'session_id');
  }

  private isProd() {
    return this.config.get<string>('NODE_ENV') === 'production';
  }

  private resolvedSameSite(): 'none' | 'strict' | 'lax' {
    const configured = this.config.get<string>('AUTH_COOKIE_SAME_SITE')?.toLowerCase();
    if (configured === 'none' || configured === 'strict' || configured === 'lax') return configured;
    return this.isProd() ? 'none' : 'lax';
  }

  /** Refresh and CSRF cookies live as long as the session (sliding, default 400 days). */
  private sessionCookieMaxAge() {
    return sessionCookieMaxAgeMs(this.config.get<string>('JWT_REFRESH_EXPIRES', DEFAULT_REFRESH_EXPIRES));
  }

  private refreshCookieOptions(maxAgeMs: number = this.sessionCookieMaxAge()) {
    const sameSite = this.resolvedSameSite();
    const secure = sameSite === 'none' ? true : this.isProd();
    return {
      httpOnly: true,
      secure,
      sameSite,
      path: REFRESH_COOKIE_PATH,
      maxAge: maxAgeMs,
      // Sign the cookie when COOKIE_SECRET is configured (set up in main.ts).
      signed: Boolean(this.config.get<string>('COOKIE_SECRET')?.trim()),
    };
  }

  private trustedMfaTtlMs() {
    const days = Number(this.config.get<string | number>('MFA_TRUSTED_DEVICE_DAYS') ?? 15);
    return Math.max(1, days) * 24 * 60 * 60 * 1000;
  }

  private trustedMfaCookieOptions(maxAgeMs: number = this.trustedMfaTtlMs()) {
    const sameSite = this.resolvedSameSite();
    const secure = sameSite === 'none' ? true : this.isProd();
    return {
      httpOnly: true,
      secure,
      sameSite,
      path: REFRESH_COOKIE_PATH,
      maxAge: maxAgeMs,
      signed: Boolean(this.config.get<string>('COOKIE_SECRET')?.trim()),
    };
  }

  /**
   * Companion cookie for double-submit CSRF. Must NOT be httpOnly so the SPA
   * can read it and echo it back in the X-CSRF-Token header.
   */
  private csrfCookieOptions(maxAgeMs: number = this.sessionCookieMaxAge()) {
    const sameSite = this.resolvedSameSite();
    const secure = sameSite === 'none' ? true : this.isProd();
    return {
      httpOnly: false,
      secure,
      sameSite,
      path: '/',
      maxAge: maxAgeMs,
    };
  }

  private writeAuthCookies(res: Response, refreshToken: string) {
    res.cookie(this.cookieName(), refreshToken, this.refreshCookieOptions());
    const csrfToken = randomUUID();
    res.cookie(CSRF_COOKIE_NAME, csrfToken, this.csrfCookieOptions());
  }

  private writeTrustedMfaCookie(res: Response, token: string) {
    res.cookie(TRUSTED_MFA_COOKIE_NAME, token, this.trustedMfaCookieOptions());
  }

  private clearAuthCookies(res: Response) {
    res.clearCookie(this.cookieName(), {
      ...this.refreshCookieOptions(0),
      maxAge: undefined as unknown as number,
    });
    res.clearCookie(CSRF_COOKIE_NAME, {
      ...this.csrfCookieOptions(0),
      maxAge: undefined as unknown as number,
    });
  }

  private clearTrustedMfaCookie(res: Response) {
    res.clearCookie(TRUSTED_MFA_COOKIE_NAME, {
      ...this.trustedMfaCookieOptions(0),
      maxAge: undefined as unknown as number,
    });
  }

  private readCookie(req: any, name: string): string | undefined {
    const signed = (req.signedCookies as Record<string, string | undefined> | undefined)?.[name];
    const plain = (req.cookies as Record<string, string | undefined> | undefined)?.[name];
    return signed ?? plain;
  }

  private hasFunctionalCookieConsent(req: any) {
    const raw = this.readCookie(req, COOKIE_CONSENT_NAME);
    if (!raw) return false;
    try {
      const parsed = JSON.parse(raw) as { functional?: boolean };
      return Boolean(parsed.functional);
    } catch {
      return raw === 'functional' || raw === 'all' || raw === 'true';
    }
  }

  @Public()
  @SystemAccess('Signs users in and up: finds the user, invitation, sign-up or session by email or token before any tenant context exists')
  @Throttle({ auth: { ttl: 60_000, limit: 10 } })
  @Get('invite')
  @ApiOperation({ summary: 'Preview invitation details (no auth)' })
  async invitePreview(@Query() query: InviteTokenDto) {
    return this.invite.preview(query.token);
  }

  @Public()
  @SystemAccess('Signs users in and up: finds the user, invitation, sign-up or session by email or token before any tenant context exists')
  @Throttle({ auth: { ttl: 60_000, limit: 10 } })
  @UseGuards(SameOriginGuard)
  @Post('invite/join-with-password')
  @ApiOperation({ summary: 'Existing account: join with the link from the mail and the password; it opens no session, the person signs in afterwards' })
  async inviteJoinWithPassword(@Req() req: Request, @Body() dto: InviteJoinWithPasswordDto) {
    // Somebody who left their last workspace cannot sign in first. Two-step is asked by the sign-in that follows.
    const email = await this.invite.invitedEmail(dto.token);
    await this.loginLockout.assertNotLocked(email);
    let user: { id: string; email: string };
    try {
      user = await this.auth.validateCredentials({ email, password: dto.password }, this.loginCtx(req));
      await this.loginLockout.recordSuccessfulAttempt(email);
    } catch (error) {
      await this.loginLockout.recordFailedAttempt(email);
      throw error;
    }
    await this.invite.joinSignedIn(dto.token, user);
    return { joined: true as const };
  }

  @Public()
  @SystemAccess('Signs users in and up: finds the user, invitation, sign-up or session by email or token before any tenant context exists')
  @Throttle({ auth: { ttl: 60_000, limit: 10 } })
  @UseGuards(SameOriginGuard)
  @Post('invite/accept')
  @ApiOperation({ summary: 'Accept invitation, set password, and sign in' })
  async inviteAccept(
    @Req() req: Request,
    @Body() dto: InviteAcceptDto,
    @Res({ passthrough: true }) res: Response,
  ) {
    const result = await this.invite.accept(dto, this.loginCtx(req));
    this.writeAuthCookies(res, result.refreshCookieValue);
    return { accessToken: result.accessToken, user: result.user };
  }

  @Public()
  @SystemAccess('Signs users in and up: finds the user, invitation, sign-up or session by email or token before any tenant context exists')
  @Throttle({ auth: { ttl: 60_000, limit: 5 } })
  @Post('mfa/login/send')
  @ApiOperation({ summary: 'Send the sign-in code again, by text message or on WhatsApp (accounts on mobile codes)' })
  async mfaLoginSend(@Body() dto: MfaLoginSendDto) {
    return this.mfa.sendLoginCode(dto.challengeToken, dto.channel);
  }

  @Public()
  @SystemAccess('Signs users in and up: finds the user, invitation, sign-up or session by email or token before any tenant context exists')
  @Throttle({ auth: { ttl: 60_000, limit: 10 } })
  @UseGuards(SameOriginGuard)
  @Post('mfa/login/verify')
  @ApiOperation({ summary: 'Complete a login MFA challenge with TOTP or backup code' })
  async mfaLoginVerify(
    @Req() req: Request,
    @Body() dto: MfaLoginVerifyDto,
    @Res({ passthrough: true }) res: Response,
  ) {
    const result = await this.mfa.verifyLogin(dto, this.loginCtx(req));
    this.writeAuthCookies(res, result.refreshCookieValue);
    if (
      this.hasFunctionalCookieConsent(req) &&
      'trustedDeviceToken' in result &&
      typeof result.trustedDeviceToken === 'string'
    ) {
      this.writeTrustedMfaCookie(res, result.trustedDeviceToken);
    } else {
      this.clearTrustedMfaCookie(res);
    }
    return { accessToken: result.accessToken, user: result.user };
  }

  @Public()
  @SystemAccess('Signs users in and up: finds the user, invitation, sign-up or session by email or token before any tenant context exists')
  @Throttle({ auth: { ttl: 60_000, limit: 5 } })
  @Post('password-reset/request')
  @ApiOperation({ summary: 'Start forgot-password flow with email OTP or magic link' })
  async passwordResetRequest(@Req() req: Request, @Body() dto: RequestPasswordResetDto) {
    return this.passwordReset.requestReset(dto, this.loginCtx(req));
  }

  @Public()
  @SystemAccess('Signs users in and up: finds the user, invitation, sign-up or session by email or token before any tenant context exists')
  @Throttle({ auth: { ttl: 60_000, limit: 10 } })
  @Get('password-reset/link')
  @ApiOperation({ summary: 'Preview magic-link password reset' })
  async passwordResetLinkPreview(@Query() query: PasswordResetLinkTokenDto) {
    return this.passwordReset.previewMagicLink(query.token);
  }

  @Public()
  @SystemAccess('Signs users in and up: finds the user, invitation, sign-up or session by email or token before any tenant context exists')
  @Throttle({ auth: { ttl: 60_000, limit: 10 } })
  @UseGuards(SameOriginGuard)
  @Post('password-reset/link/complete')
  @ApiOperation({ summary: 'Complete password reset using a magic link and sign in' })
  async passwordResetLinkComplete(
    @Req() req: Request,
    @Body() dto: CompletePasswordResetLinkDto,
    @Res({ passthrough: true }) res: Response,
  ) {
    const result = await this.passwordReset.completeMagicLink(dto, this.loginCtx(req));
    // An account with an authenticator gets the login challenge, and no session yet.
    if ('mfaRequired' in result) return result;
    this.writeAuthCookies(res, result.refreshCookieValue);
    return { accessToken: result.accessToken, user: result.user };
  }

  @Public()
  @SystemAccess('Signs users in and up: finds the user, invitation, sign-up or session by email or token before any tenant context exists')
  @Throttle({ auth: { ttl: 60_000, limit: 10 } })
  @UseGuards(SameOriginGuard)
  @Post('password-reset/otp/complete')
  @ApiOperation({ summary: 'Complete password reset using an OTP and sign in' })
  async passwordResetOtpComplete(
    @Req() req: Request,
    @Body() dto: CompletePasswordResetOtpDto,
    @Res({ passthrough: true }) res: Response,
  ) {
    const result = await this.passwordReset.completeOtp(dto, this.loginCtx(req));
    // An account with an authenticator gets the login challenge, and no session yet.
    if ('mfaRequired' in result) return result;
    this.writeAuthCookies(res, result.refreshCookieValue);
    return { accessToken: result.accessToken, user: result.user };
  }

  @Public()
  @SystemAccess('Signs users in and up: finds the user, invitation, sign-up or session by email or token before any tenant context exists')
  @Throttle({ auth: { ttl: 60_000, limit: 10 } })
  @UseGuards(SameOriginGuard)
  @Post('login')
  @ApiOperation({
    summary: 'Authenticate with email + password',
    description:
      'On success: sets an httpOnly refresh-token cookie and a CSRF companion cookie, and returns a short-lived access token in the JSON body.',
  })
  @ApiResponse({ status: 201, description: 'Login successful.' })
  @ApiResponse({ status: 401, description: 'Invalid credentials.' })
  @ApiResponse({ status: 429, description: 'Too many login attempts.' })
  async login(@Req() req: Request, @Body() dto: LoginDto, @Res({ passthrough: true }) res: Response) {
    const from = this.loginCtx(req);
    await this.loginLockout.assertNotLocked(dto.email);
    try {
      const user = await this.auth.validateCredentials(dto);
      const ctx = { ...from, passwordSetAt: user.passwordChangedAt };
      await this.loginLockout.recordSuccessfulAttempt(dto.email);
      if (user.mfaEnabled) {
        const hasFunctionalConsent = this.hasFunctionalCookieConsent(req);
        const trustedDeviceToken = hasFunctionalConsent
          ? this.readCookie(req, TRUSTED_MFA_COOKIE_NAME)
          : undefined;
        if (await this.mfa.verifyTrustedDevice(user.id, trustedDeviceToken, ctx)) {
          const result = await this.auth.issueSessionForUser(user.id, ctx);
          this.writeAuthCookies(res, result.refreshCookieValue);
          return { accessToken: result.accessToken, user: result.user };
        }
        if (this.readCookie(req, TRUSTED_MFA_COOKIE_NAME)) {
          this.clearTrustedMfaCookie(res);
        }
        return this.mfa.createLoginChallenge(user.id, user.email, ctx);
      }
      const result = await this.auth.issueSessionForUser(user.id, ctx);
      this.writeAuthCookies(res, result.refreshCookieValue);
      return { accessToken: result.accessToken, user: result.user };
    } catch (error) {
      await this.loginLockout.recordFailedAttempt(dto.email);
      throw error;
    }
  }

  private loginCtx(req: any) {
    // req.ip honours 'trust proxy'; the leftmost X-Forwarded-For entry is chosen by the client.
    const ip = req.ip;
    return {
      ip: ip ?? null,
      userAgent: (req.headers['user-agent'] as string | undefined) ?? null,
      requestId: (req as RequestContextRequest)?.requestId,
    };
  }

  /**
   * Context for the native routes (`auth/mobile/*`): adds the phone app's client, device and
   * capabilities (common/auth/app-session.ts). Requests without `X-Client: mobile-app` (the
   * installed app, the desktop app) get the old rules; only the device name is kept for them.
   */
  private mobileCtx(req: any, bodyDeviceName?: string | null): LoginContext {
    return { ...this.loginCtx(req), ...readNativeClient(req.headers ?? {}, bodyDeviceName) };
  }

  private mobileAuthResponse(
    result: {
      accessToken: string;
      refreshCookieValue: string;
      user: unknown;
    },
    ctx: LoginContext = {},
  ) {
    assertAppCanGoOn((result.user as { onboardingStage?: string } | null)?.onboardingStage, ctx.capabilities);
    return {
      accessToken: result.accessToken,
      refreshToken: result.refreshCookieValue,
      user: result.user,
    };
  }

  /** Number sign-in is for the phone apps only (X-Client with the name of one, and a device id). */
  private phoneAppCtx(req: Request, message = 'Signing in with a mobile number works in the SoftdigitIMS phone app.') {
    const ctx = this.mobileCtx(req);
    if (!isPhoneApp(ctx.client) || !ctx.deviceId) {
      throw new BadRequestException(message);
    }
    return ctx;
  }

  private hrAppCtx(req: Request) {
    const ctx = this.phoneAppCtx(req, 'This works in the HR app.');
    if (ctx.client !== HR_APP_CLIENT) throw new BadRequestException('This works in the HR app.');
    return ctx;
  }

  private googleAppCtx(req: Request) {
    return this.phoneAppCtx(req, 'This Google sign-in works in the SoftdigitIMS phone app.');
  }

  /**
   * A phone app Google sign-in reached the account: tokens (and a device token), or the
   * authenticator step. A phone the account did not remember gets the new-sign-in email; no
   * emailed code, because Google already proved the mailbox.
   */
  private async googleSignedIn(done: Awaited<ReturnType<GoogleOnboardingService['finishApp']>>, ctx: LoginContext, req: Request) {
    await this.phoneSignIn.noticeIfNewPhone(done.userId, ctx, this.deviceToken(req as never), 'google');
    if (done.result.mfaRequired) return done.result;
    return this.signedIn(done.result, ctx, req as never);
  }

  @Public()
  @Get('mobile/sign-in-options')
  @ApiOperation({ summary: 'Phone app: which ways to sign in are available (number sign-in only while text messages are on)' })
  mobileSignInOptions() {
    return { ...this.phoneSignIn.options(), google: this.googleOnboarding.available() };
  }

  @Public()
  @SystemAccess('Starts a phone app Google sign-in before any account or tenant context exists')
  @Throttle({ auth: { ttl: 60_000, limit: 10 } })
  @Post('mobile/google/start')
  @ApiOperation({ summary: 'Phone app: start Continue with Google; returns the single-use link the secure browser tab opens (2 minutes)' })
  async mobileGoogleStart(@Req() req: Request, @Body() dto: MobileGoogleStartDto) {
    const ctx = this.googleAppCtx(req);
    return this.googleOnboarding.startApp(dto, ctx.deviceId!, ctx.client);
  }

  @Public()
  @SystemAccess('Finishes a phone app Google sign-in: finds the account by the Google identity before any tenant context exists')
  @Throttle({ auth: { ttl: 60_000, limit: 10 } })
  @Post('mobile/google/exchange')
  @ApiOperation({ summary: 'Phone app: exchange the one-time code from the browser tab (same phone, its secret, once); returns tokens, an authenticator challenge, or the connect / create-account step with a ticket' })
  async mobileGoogleExchange(@Req() req: Request, @Body() dto: MobileGoogleExchangeDto) {
    const ctx = this.googleAppCtx(req);
    const exchanged = await this.googleOnboarding.exchangeApp(dto.code, dto.verifier, ctx.deviceId!);
    if (exchanged.next !== 'finish') return exchanged;
    return this.googleSignedIn(await this.googleOnboarding.finishApp(exchanged.ticket, ctx), ctx, req);
  }

  @Public()
  @SystemAccess('Connects Google to an existing account with its password before any tenant context exists')
  @Throttle({ auth: { ttl: 60_000, limit: 10 } })
  @Post('mobile/google/link')
  @ApiOperation({ summary: 'Phone app: an account already uses this Google email; its password connects Google once and signs in (5 tries)' })
  async mobileGoogleLink(@Req() req: Request, @Body() dto: MobileGoogleLinkDto) {
    const ctx = this.googleAppCtx(req);
    return this.googleSignedIn(await this.googleOnboarding.linkApp(dto.ticket, dto.password, ctx), ctx, req);
  }

  @Public()
  @SystemAccess('Creates an account from a phone app Google sign-in before any tenant context exists')
  @Throttle({ auth: { ttl: 60_000, limit: 5 } })
  @Post('mobile/google/confirm-signup')
  @ApiOperation({ summary: 'Phone app: no account uses this Google account and the person chose to create one; signs in at the survey step' })
  async mobileGoogleConfirmSignup(@Req() req: Request, @Body() dto: MobileGoogleTicketDto) {
    const ctx = this.googleAppCtx(req);
    return this.googleSignedIn(await this.googleOnboarding.confirmSignupApp(dto.ticket, ctx), ctx, req);
  }

  @Public()
  @SystemAccess('Finds the account by its verified mobile number before any tenant context exists')
  @Throttle(signInStep(5))
  @Post('mobile/phone/start')
  @ApiOperation({ summary: 'Phone app: send a sign-in code to the account’s mobile number; returns a ticket (same answer for every number)' })
  async mobilePhoneStart(@Req() req: Request, @Body() dto: PhoneStartDto) {
    const ctx = this.phoneAppCtx(req);
    return this.phoneSignIn.start(dto.phone, { deviceId: ctx.deviceId, ip: ctx.ip }, this.deviceToken(req as never), ctx.client);
  }

  @Public()
  @SystemAccess('Signs a user in by a phone code before any tenant context exists')
  @Throttle(signInStep(10))
  @Post('mobile/phone/verify')
  @ApiOperation({ summary: 'Phone app: sign in with the code; returns tokens, an authenticator challenge (two-step on), or an emailed-code step (a phone the account does not remember)' })
  async mobilePhoneVerify(@Req() req: Request, @Body() dto: PhoneVerifyDto) {
    const ctx = this.phoneAppCtx(req);
    const result = await this.phoneSignIn.verify(dto.ticket, dto.code, ctx, this.deviceToken(req as never));
    if ('emailCodeRequired' in result || result.mfaRequired) return result;
    return this.signedIn(result, ctx, req as never);
  }

  @Public()
  @SystemAccess('Signs a user in by the code emailed for a new phone before any tenant context exists')
  @Throttle(signInStep(10))
  @Post('mobile/phone/email/verify')
  @ApiOperation({ summary: 'Phone app: finish a number sign-in on a new phone with the code sent to the account email' })
  async mobilePhoneEmailVerify(@Req() req: Request, @Body() dto: PhoneVerifyDto) {
    const ctx = this.phoneAppCtx(req);
    const result = await this.phoneSignIn.verifyEmailCode(dto.ticket, dto.code, ctx);
    return this.signedIn(result, ctx, req as never);
  }

  @Public()
  @SystemAccess('Opens a staff login by the one-time code HR shows, before any tenant context exists')
  // A whole shop joins on one internet connection on the first day; each code allows five tries.
  @Throttle({ auth: { ttl: 60_000, limit: 60 } })
  @Post('mobile/staff-code')
  @ApiOperation({ summary: 'HR app: sign in with the one-time code HR shows, in place of the SMS code; joins the company on the first use' })
  async mobileStaffCode(@Req() req: Request, @Body() dto: HrCodeDto) {
    const ctx = this.hrAppCtx(req);
    return this.signedIn(await this.phoneSignIn.verifyHrCode(dto.phone, dto.code, ctx), ctx, req as never);
  }

  @ApiBearerAuth()
  @AllowStaff()
  @AllowAfterLastDay('LEAVE')
  @Get('mobile/staff-invitations')
  @ApiOperation({ summary: 'HR app, signed in: companies that invited your own proven mobile number ("Join this company?")' })
  staffInvitations(@CurrentUser() user: RequestUser) {
    return this.staffJoin.invitationsFor(user);
  }

  @ApiBearerAuth()
  @Throttle({ auth: { ttl: 60_000, limit: 10 } })
  @AllowStaff()
  @AllowAfterLastDay('LEAVE')
  @Post('mobile/staff-invitations/:id/join')
  @ApiOperation({ summary: 'HR app, signed in: join that company and switch to it; new tokens returned' })
  async joinStaffInvitation(@CurrentUser() user: RequestUser, @Param('id', new ParseUUIDPipe()) id: string, @Body() dto: StaffInvitationJoinDto, @Req() req: Request) {
    const ctx = this.hrAppCtx(req);
    if (user.supportSessionId) throw new ForbiddenException('Support cannot do this for the person.');
    // The session is checked before joining, so a wrong token never leaves a half-finished join.
    const sessionId = await this.auth.getSessionIdFromRefreshToken(dto.refreshToken);
    const companyId = await this.staffJoin.accept(user, id, sessionId, ctx);
    return this.mobileAuthResponse(await this.auth.switchWorkspace(dto.refreshToken, user, companyId, ctx), ctx);
  }

  @Public()
  @SystemAccess('Starts a phone app sign-up before any account or tenant context exists')
  @Throttle({ auth: { ttl: 60_000, limit: 5 } })
  @Post('mobile/signup/start')
  @ApiOperation({ summary: 'Phone app sign-up, step 1: name, email and the terms; a code goes to the email' })
  async mobileSignupStart(@Req() req: Request, @Body() dto: MobileSignupStartDto) {
    const ctx = this.phoneAppCtx(req);
    return this.mobileSignup.start(dto, { deviceId: ctx.deviceId, ip: ctx.ip });
  }

  @Public()
  @SystemAccess('Checks a phone app sign-up email code before any account or tenant context exists')
  @Throttle({ auth: { ttl: 60_000, limit: 10 } })
  @Post('mobile/signup/email/verify')
  @ApiOperation({ summary: 'Phone app sign-up, step 2: the emailed code' })
  async mobileSignupEmailVerify(@Req() req: Request, @Body() dto: MobileSignupCodeDto) {
    return this.mobileSignup.verifyEmail(dto.ticket, dto.code, this.phoneAppCtx(req));
  }

  @Public()
  @SystemAccess('Sends a phone app sign-up text-message code before any account or tenant context exists')
  @Throttle(signInStep(5))
  @Post('mobile/signup/phone/start')
  @ApiOperation({ summary: 'Phone app sign-up, step 3: a text-message code to the number (after the email is proved)' })
  async mobileSignupPhoneStart(@Req() req: Request, @Body() dto: MobileSignupPhoneStartDto) {
    return this.mobileSignup.startPhone(dto.ticket, dto.phone, this.phoneAppCtx(req));
  }

  @Public()
  @SystemAccess('Creates the phone app account once its email and number are proved')
  @Throttle({ auth: { ttl: 60_000, limit: 10 } })
  @Post('mobile/signup/phone/verify')
  @ApiOperation({ summary: 'Phone app sign-up, step 4: the text-message code; creates the account and signs in' })
  async mobileSignupPhoneVerify(@Req() req: Request, @Body() dto: MobileSignupPhoneVerifyDto) {
    const ctx = this.phoneAppCtx(req);
    const result = await this.mobileSignup.verifyPhone(dto.ticket, dto.phoneTicket, dto.code, ctx);
    return this.signedIn(result, ctx, req as never);
  }

  @Public()
  @SystemAccess('Signs users in and up: finds the user, invitation, sign-up or session by email or token before any tenant context exists')
  @Throttle({ auth: { ttl: 60_000, limit: 10 } })
  @Post('mobile/login')
  @ApiOperation({
    summary: 'Mobile: authenticate with email + password',
    description:
      'Returns access and refresh tokens in the JSON body (no httpOnly cookies). For native Expo clients.',
  })
  @ApiResponse({ status: 201, description: 'Login successful.' })
  async mobileLogin(@Req() req: RequestContextRequest, @Body() dto: LoginDto) {
    const from = this.mobileCtx(req, dto.deviceName);
    await this.loginLockout.assertNotLocked(dto.email);
    try {
      const user = await this.auth.validateCredentials(dto, from);
      const ctx = { ...from, passwordSetAt: user.passwordChangedAt };
      await this.loginLockout.recordSuccessfulAttempt(dto.email);
      if (user.mfaEnabled) {
        return this.mfa.createLoginChallenge(user.id, user.email, ctx);
      }
      const result = await this.auth.issueSessionForUser(user.id, ctx);
      return await this.signedIn(result, ctx, req as never);
    } catch (error) {
      await this.loginLockout.recordFailedAttempt(dto.email);
      throw error;
    }
  }

  @Public()
  @SystemAccess('Sets a new password with the emailed code before any tenant context exists')
  @Throttle({ auth: { ttl: 60_000, limit: 5 } })
  @Post('mobile/password-reset/complete')
  @ApiOperation({ summary: 'Phone app: set a new password with the code from password-reset/request (method otp), and sign in; returns tokens or the two-step challenge' })
  @ApiResponse({ status: 400, description: 'RESET_CODE_REFUSED: the code is wrong, has ended, or was never sent.' })
  async mobilePasswordResetComplete(@Req() req: Request, @Body() dto: CompleteAppPasswordResetDto) {
    const ctx = this.phoneAppCtx(req, 'This works in the SoftdigitIMS phone apps.');
    const result = await this.passwordReset.completeOtpInApp(dto, ctx);
    // The new password works at once, also after too many wrong old ones.
    await this.loginLockout.recordSuccessfulAttempt(dto.email);
    if ('mfaRequired' in result) return result;
    return this.signedIn(result, ctx, req as never);
  }

  @Public()
  @SystemAccess('Signs users in and up: finds the user, invitation, sign-up or session by email or token before any tenant context exists')
  // A whole shop renews at one address when it opens. Both, because the limit for every route is lower.
  @Throttle({ auth: { ttl: 60_000, limit: 300 }, global: { ttl: 60_000, limit: 300 } })
  @Post('mobile/refresh')
  @ApiOperation({
    summary: 'Mobile: rotate refresh token and return new access token',
    description: 'Accepts refresh token in JSON body. No CSRF cookie required.',
  })
  @ApiResponse({ status: 401, description: 'Sign in again. A phone app also hears why, on the phone of the sign-in: ACCESS_ENDED, SIGNED_OUT or, in the HR app, PHONE_SIGNED_OUT.' })
  @ApiResponse({ status: 403, description: 'The company is suspended, or two-step verification has to be set up first. A phone app keeps its refresh token and may send it again later.' })
  async mobileRefresh(@Req() req: Request, @Body() dto: MobileRefreshDto) {
    const ctx = { ...this.mobileCtx(req), idleMs: dto.idleMs };
    const result = await this.auth.refreshFromToken(dto.refreshToken, ctx);
    return this.mobileAuthResponse(result, ctx);
  }

  @Public()
  @SystemAccess('Signs users in and up: finds the user, invitation, sign-up or session by email or token before any tenant context exists')
  @Throttle({ auth: { ttl: 60_000, limit: 10 } })
  @Post('mobile/mfa/login/verify')
  @ApiOperation({
    summary: 'Mobile/desktop: complete a login MFA challenge',
    description:
      'Same as mfa/login/verify but returns the refresh token in the JSON body instead of cookies. Remember-device is not offered to native clients.',
  })
  async mobileMfaLoginVerify(@Req() req: Request, @Body() dto: MfaLoginVerifyDto) {
    const ctx = this.mobileCtx(req);
    const result = await this.mfa.verifyLogin({ ...dto, rememberDevice: false }, ctx);
    return this.signedIn(result, ctx, req as never);
  }

  @AllowDuringOnboarding()
  @AllowStaff()
  @AllowAfterLastDay('LEAVE')
  @Post('mobile/logout')
  @ApiBearerAuth()
  @ApiOperation({ summary: 'Mobile: revoke refresh session' })
  async mobileLogout(
    @CurrentUser() user: RequestUser,
    @Body() dto: MobileLogoutDto,
    @Req() req: Request,
  ) {
    const sessionId = await this.auth.getSessionIdFromRefreshToken(dto.refreshToken);
    // Without a renewal token that still works, the HR app's access token says which phone it is.
    if (!sessionId && user.appDeviceId && this.mobileCtx(req).client === HR_APP_CLIENT) await this.auth.signOutHrPhone(user.id, user.appDeviceId);
    else await this.auth.logout(user.id, sessionId);
    return { ok: true };
  }

  @Public()
  @Post('cookies/functional/clear')
  @ApiOperation({ summary: 'Clear functional cookies that require user consent' })
  async clearFunctionalCookies(@Res({ passthrough: true }) res: Response) {
    this.clearTrustedMfaCookie(res);
    return { ok: true };
  }

  @Public()
  @SystemAccess('Signs users in and up: finds the user, invitation, sign-up or session by email or token before any tenant context exists')
  @Throttle({ auth: { ttl: 60_000, limit: 30 } })
  @UseGuards(CsrfGuard)
  @Post('refresh')
  @ApiOperation({
    summary: 'Rotate the session cookie and return a new access token',
    description:
      'Requires both the session cookie (set on login) and an `X-CSRF-Token` header matching the `csrf_token` cookie (double-submit anti-CSRF).',
  })
  @ApiResponse({ status: 401, description: 'Missing/invalid/replayed refresh token.' })
  @ApiResponse({ status: 403, description: 'CSRF token missing or invalid.' })
  async refresh(@Req() req: any, @Res({ passthrough: true }) res: Response) {
    const token = (req.cookies?.[this.cookieName()] ??
      req.signedCookies?.[this.cookieName()]) as
      | string
      | undefined;
    // The browser reports how long its user has been idle, for the idle timeout (B1.2).
    const result = await this.auth.refreshFromToken(token, { ...this.loginCtx(req), idleMs: parseIdleMs(req.body?.idleMs) });
    this.writeAuthCookies(res, result.refreshCookieValue);
    return { accessToken: result.accessToken, user: result.user };
  }

  @UseGuards(CsrfGuard)
  @AllowDuringOnboarding()
  @AllowStaff()
  @AllowAfterLastDay('LEAVE')
  @Post('logout')
  @ApiBearerAuth()
  @ApiOperation({ summary: 'Revoke the current refresh token and clear cookies' })
  async logout(
    @CurrentUser() user: RequestUser,
    @Req() req: any,
    @Res({ passthrough: true }) res: Response,
  ) {
    const refreshToken = req.cookies?.[this.cookieName()] as string | undefined;
    const signedRefreshToken = req.signedCookies?.[this.cookieName()];
    const sessionId = await this.auth.getSessionIdFromRefreshToken(refreshToken ?? signedRefreshToken);
    await this.auth.logout(user.id, sessionId);
    this.clearAuthCookies(res);
    return { ok: true };
  }

  @ApiBearerAuth()
  @AllowDuringOnboarding()
  @AllowStaff()
  @Get('me')
  @ApiOperation({ summary: 'Return the current session user' })
  async me(@CurrentUser() user: RequestUser) {
    // As the session's active company sees them (role, shop), with their other workspaces.
    return this.auth.me(user.id, user.companyId);
  }

  @ApiBearerAuth()
  @UseGuards(CsrfGuard)
  @Throttle({ auth: { ttl: 60_000, limit: 10 } })
  // Joining is also how someone who has not created their own workspace gets their first one.
  @AllowDuringOnboarding(OnboardingStage.PROFILE, OnboardingStage.PLAN)
  @AllowStaff()
  @AllowAfterLastDay('LEAVE')
  @Post('invite/join')
  @ApiOperation({ summary: 'Signed in: accept an invitation sent to your email, join that workspace and switch to it' })
  async inviteJoin(@CurrentUser() user: RequestUser, @Body() dto: InviteTokenDto, @Req() req: any, @Res({ passthrough: true }) res: Response) {
    const companyId = await this.invite.joinSignedIn(dto.token, user);
    const token = (req.cookies?.[this.cookieName()] ?? req.signedCookies?.[this.cookieName()]) as string | undefined;
    const result = await this.auth.switchWorkspace(token, user, companyId, this.loginCtx(req));
    this.writeAuthCookies(res, result.refreshCookieValue);
    return { accessToken: result.accessToken, user: result.user };
  }

  @ApiBearerAuth()
  @UseGuards(CsrfGuard)
  @Throttle({ auth: { ttl: 60_000, limit: 20 } })
  @AllowStaff()
  @AllowAfterLastDay('LEAVE')
  @Post('workspaces/switch')
  @ApiOperation({ summary: 'Switch this session to another workspace the person belongs to; rotates the session cookie and returns a new access token' })
  async switchWorkspace(@CurrentUser() user: RequestUser, @Body() dto: SwitchWorkspaceDto, @Req() req: any, @Res({ passthrough: true }) res: Response) {
    const token = (req.cookies?.[this.cookieName()] ?? req.signedCookies?.[this.cookieName()]) as string | undefined;
    const result = await this.auth.switchWorkspace(token, user, dto.companyId, this.loginCtx(req));
    this.writeAuthCookies(res, result.refreshCookieValue);
    return { accessToken: result.accessToken, user: result.user };
  }

  @Public()
  @SystemAccess('Accepts an invitation and creates the invited account before any tenant context exists')
  @Throttle({ auth: { ttl: 60_000, limit: 10 } })
  @Post('mobile/invite/accept')
  @ApiOperation({ summary: 'Phone app: a new person accepts an invitation with a password; joins that workspace and signs in (no captcha: the emailed token is the proof)' })
  async mobileInviteAccept(@Req() req: Request, @Body() dto: MobileInviteAcceptDto) {
    const ctx = this.phoneAppCtx(req, 'This invitation works in the SoftdigitIMS phone app.');
    const result = await this.invite.accept({ token: dto.token, password: dto.password, name: dto.name }, ctx, { captcha: false });
    return this.signedIn(result, ctx, req as never);
  }

  @ApiBearerAuth()
  @Throttle({ auth: { ttl: 60_000, limit: 10 } })
  // Joining is also how someone who has not created their own workspace gets their first one.
  @AllowDuringOnboarding(OnboardingStage.PROFILE, OnboardingStage.PLAN)
  @AllowStaff()
  @AllowAfterLastDay('LEAVE')
  @Post('mobile/invite/join')
  @ApiOperation({ summary: 'Phone app, signed in as the invited email: join that workspace and switch to it; new tokens returned' })
  async mobileInviteJoin(@CurrentUser() user: RequestUser, @Body() dto: MobileInviteJoinDto, @Req() req: Request) {
    const ctx = this.phoneAppCtx(req, 'This invitation works in the SoftdigitIMS phone app.');
    const companyId = await this.invite.joinSignedIn(dto.token, user);
    const result = await this.auth.switchWorkspace(dto.refreshToken, user, companyId, ctx);
    return this.mobileAuthResponse(result, ctx);
  }

  @ApiBearerAuth()
  @Throttle({ auth: { ttl: 60_000, limit: 20 } })
  @AllowStaff()
  @AllowAfterLastDay('LEAVE')
  @Post('mobile/workspaces/switch')
  @ApiOperation({ summary: 'Apps: switch to another workspace; refresh token in the body, new tokens returned' })
  async mobileSwitchWorkspace(@CurrentUser() user: RequestUser, @Body() dto: MobileSwitchWorkspaceDto, @Req() req: Request) {
    const ctx = this.mobileCtx(req);
    const result = await this.auth.switchWorkspace(dto.refreshToken, user, dto.companyId, ctx);
    return this.mobileAuthResponse(result, ctx);
  }

  @ApiBearerAuth()
  @RequireStepUp()
  @Throttle({ auth: { ttl: 60_000, limit: 10 } })
  @AllowHrAlone()
  @Post('mobile/google/link/start')
  @ApiOperation({ summary: 'Phone app: connect Google to the signed-in account (step-up); returns the begin link for the secure browser tab' })
  async mobileGoogleLinkStart(@CurrentUser() user: RequestUser, @Body() dto: MobileGoogleLinkStartDto) {
    if (!user.appDeviceId) throw new BadRequestException('This works in the SoftdigitIMS phone app.');
    await this.mfa.assertMayAddWayIn(user);
    return this.googleOnboarding.startAppLink(user.id, dto.returnUrl, user.appDeviceId);
  }

  @ApiBearerAuth()
  @RequireStepUp()
  @Throttle({ auth: { ttl: 60_000, limit: 5 } })
  @AllowHrAlone()
  @Post('mobile/sessions/sign-out-everywhere')
  @ApiOperation({ summary: 'Phone app: sign out every other device (step-up); also forgets their remembered-phone and step-up keys, trusted two-step devices and notification registrations' })
  async mobileSignOutEverywhere(@CurrentUser() user: RequestUser, @Body() dto: MobileLogoutDto, @Req() req: Request) {
    if (!user.appDeviceId) throw new BadRequestException('This works in the SoftdigitIMS phone app.');
    const sessionId = await this.auth.getSessionIdFromRefreshToken(dto.refreshToken);
    if (!sessionId) throw new BadRequestException('Sign in again on this phone, then try again.');
    return this.auth.signOutEverywhereElse(user.id, sessionId, user.appDeviceId, this.mobileCtx(req));
  }

  @ApiBearerAuth()
  @AllowHrAlone()
  @Get('account-security')
  @ApiOperation({ summary: 'Whether two-step verification is on (and recommended for this role) and whether Google is connected' })
  async accountSecurity(@CurrentUser() user: RequestUser) {
    const security = await this.auth.accountSecurity(user.id, user.role);
    // The page offers to turn it off only to those who may.
    return { ...security, mfaRequired: (await this.mfa.whyItStaysOn(user.id, user.role, user.sessionId)) !== null };
  }

  @ApiBearerAuth()
  @UseGuards(CsrfGuard)
  @AllowHrAlone()
  @Post('google/link/start')
  @ApiOperation({ summary: 'Connect Google to the signed-in account (redirects through Google, then back to Settings)' })
  async googleLinkStart(@CurrentUser() user: RequestUser, @Res({ passthrough: true }) res: Response) {
    await this.mfa.assertMayAddWayIn(user);
    const result = await this.googleOnboarding.startLink(user.id);
    res.cookie('google_onboarding', result.session, { httpOnly: true, secure: this.isProd(), sameSite: 'lax', path: '/api/v1/auth/onboarding', maxAge: 10 * 60_000 });
    res.setHeader('Cache-Control', 'no-store');
    return { authorizationUrl: result.authorizationUrl };
  }

  @ApiBearerAuth()
  @AllowDuringOnboarding()
  @AllowStaff()
  @Get('mfa/status')
  @ApiOperation({ summary: 'Return the current user MFA status' })
  async mfaStatus(@CurrentUser() user: RequestUser) {
    return this.mfa.getStatus(user.id);
  }

  @ApiBearerAuth()
  @AllowDuringOnboarding()
  @AllowStaff()
  @Post('mfa/settings/enroll/start')
  @ApiOperation({ summary: 'Start authenticator setup for the current user from settings' })
  async mfaSettingsEnrollStart(@CurrentUser() user: RequestUser, @Req() req: Request, @Body() dto: MfaAppStartDto) {
    await this.staffJoin.assertOwnSignIn(user);
    await this.mfa.assertMayAddWayIn(user);
    return this.mfa.startAccountEnrollment(user.id, this.loginCtx(req), dto?.currentCode);
  }

  @ApiBearerAuth()
  @AllowDuringOnboarding()
  @Throttle({ auth: { ttl: 60_000, limit: 5 } })
  @AllowStaff()
  @Post('mfa/settings/phone/start')
  @ApiOperation({ summary: 'Two-step by mobile code: check the number and send it a code' })
  async mfaPhoneStart(@CurrentUser() user: RequestUser, @Req() req: Request, @Body() dto: MfaPhoneStartDto) {
    await this.staffJoin.assertOwnSignIn(user);
    await this.mfa.assertMayAddWayIn(user);
    await this.mfa.assertFirstNumberConfirmed(user, (req as unknown as { headers: Record<string, unknown> }).headers);
    return this.mfa.startPhoneEnrollment(user.id, dto, this.loginCtx(req));
  }

  @ApiBearerAuth()
  @AllowDuringOnboarding()
  @Throttle({ auth: { ttl: 60_000, limit: 5 } })
  @AllowStaff()
  @Post('mfa/settings/phone/resend')
  @ApiOperation({ summary: 'Send the setup code again, by text message or on WhatsApp' })
  async mfaPhoneResend(@CurrentUser() user: RequestUser, @Body() dto: MfaPhoneResendDto) {
    await this.staffJoin.assertOwnSignIn(user);
    return this.mfa.resendPhoneEnrollment(user.id, dto);
  }

  @ApiBearerAuth()
  @AllowDuringOnboarding()
  @Throttle({ auth: { ttl: 60_000, limit: 10 } })
  @AllowStaff()
  @Post('mfa/settings/phone/verify')
  @ApiOperation({ summary: 'Turn on two-step by mobile code with the code sent to the number' })
  async mfaPhoneVerify(@CurrentUser() user: RequestUser, @Req() req: Request, @Body() dto: MfaPhoneVerifyDto) {
    await this.staffJoin.assertOwnSignIn(user);
    await this.mfa.assertMayAddWayIn(user);
    return this.mfa.verifyPhoneEnrollment(user.id, dto, { ...this.loginCtx(req), sessionId: user.sessionId });
  }

  @ApiBearerAuth()
  @Throttle({ auth: { ttl: 60_000, limit: 5 } })
  @AllowStaff()
  @Post('mfa/settings/code')
  @ApiOperation({ summary: 'Send a code to the account’s number before changing two-step settings' })
  async mfaSettingsCode(@CurrentUser() user: RequestUser, @Body() dto: MfaChannelDto) {
    return this.mfa.sendSettingsCode(user.id, dto.channel);
  }

  @ApiBearerAuth()
  @AllowDuringOnboarding()
  @AllowStaff()
  @Post('mfa/settings/enroll/verify')
  @ApiOperation({ summary: 'Verify authenticator setup for the current user and issue backup codes' })
  async mfaSettingsEnrollVerify(
    @CurrentUser() user: RequestUser,
    @Req() req: Request,
    @Body() dto: MfaEnrollVerifyDto,
  ) {
    await this.staffJoin.assertOwnSignIn(user);
    await this.mfa.assertMayAddWayIn(user);
    return this.mfa.verifyAccountEnrollment(user.id, dto, { ...this.loginCtx(req), sessionId: user.sessionId });
  }

  @ApiBearerAuth()
  @RequireStepUp()
  @Throttle({ auth: { ttl: 60_000, limit: 5 } })
  @AllowHrAlone()
  @Post('mfa/settings/backup-codes/regenerate')
  @ApiOperation({ summary: 'Regenerate current user backup codes after TOTP confirmation' })
  async mfaSettingsRegenerateBackupCodes(
    @CurrentUser() user: RequestUser,
    @Body() dto: MfaSettingsVerifyDto,
    @Req() req: Request,
  ) {
    await this.mfa.assertMayAddWayIn(user);
    return this.mfa.regenerateBackupCodes(user.id, dto, this.loginCtx(req));
  }

  @ApiBearerAuth()
  @RequireStepUp()
  @Throttle({ auth: { ttl: 60_000, limit: 5 } })
  @AllowHrAlone()
  @Post('mfa/settings/method/remove')
  @ApiOperation({ summary: 'Stop using the mobile codes or the authenticator app and keep the other, after a code from either' })
  async mfaSettingsRemoveMethod(
    @CurrentUser() user: RequestUser,
    @Body() dto: MfaRemoveMethodDto,
    @Res({ passthrough: true }) res: Response,
    @Req() req: Request,
  ) {
    await this.mfa.assertMayAddWayIn(user);
    const result = await this.mfa.removeMethod(user.id, dto, this.loginCtx(req));
    this.clearTrustedMfaCookie(res);
    return result;
  }

  @ApiBearerAuth()
  @RequireStepUp()
  @Throttle({ auth: { ttl: 60_000, limit: 5 } })
  @AllowStaff()
  @Post('mfa/settings/disable')
  @ApiOperation({ summary: 'Disable MFA for the current user after TOTP confirmation' })
  async mfaSettingsDisable(
    @CurrentUser() user: RequestUser,
    @Body() dto: MfaSettingsVerifyDto,
    @Res({ passthrough: true }) res: Response,
    @Req() req: Request,
  ) {
    await this.mfa.assertMayAddWayIn(user);
    const result = await this.mfa.disableAccountMfa(user.id, dto, { ...this.loginCtx(req), sessionId: user.sessionId });
    this.clearTrustedMfaCookie(res);
    return result;
  }

  @ApiBearerAuth()
  @AllowHrAlone()
  @Patch('profile')
  @ApiOperation({ summary: 'Update the current user profile (and optional avatar upload)' })
  @UseInterceptors(FileInterceptor('avatar', avatarMulterOptions))
  async updateProfile(
    @CurrentUser() user: RequestUser,
    @Body() dto: UpdateProfileDto,
    @UploadedFile() avatar?: Express.Multer.File,
  ) {
    return this.auth.updateProfile(user.id, dto, avatar, user.permissions, { companyId: user.companyId ?? null, shopId: user.shopId ?? null });
  }

  @ApiBearerAuth()
  @RequireStepUp()
  @AllowHrAlone()
  @Patch('password')
  @ApiOperation({ summary: 'Change current user password (revokes any active refresh tokens)' })
  async updatePassword(@CurrentUser() user: RequestUser, @Body() dto: UpdatePasswordDto, @Req() req: Request) {
    return this.auth.updatePassword(user.id, dto, this.loginCtx(req));
  }

  @ApiBearerAuth()
  @AllowHrAlone()
  @Get('sessions')
  @ApiOperation({ summary: 'List active refresh sessions for the current user; `current` marks this browser' })
  async listSessions(@CurrentUser() user: RequestUser, @Req() req: any) {
    const token = (req.cookies?.[this.cookieName()] ?? req.signedCookies?.[this.cookieName()]) as string | undefined;
    const currentId = await this.auth.getSessionIdFromRefreshToken(token);
    const sessions = await this.auth.listSessions(user.id);
    return { sessions: sessions.map((s) => ({ ...s, current: s.id === currentId })) };
  }

  @ApiBearerAuth()
  @UseGuards(CsrfGuard)
  @RequirePermission('security:manage')
  @Put('session-policy')
  @ApiOperation({ summary: 'Admin: set the idle timeout (hours, 0 = off) and per-person session limit (0 = none)' })
  async updateSessionPolicy(@CurrentUser() actor: RequestUser, @Body() dto: SessionPolicyDto) {
    if (!actor.companyId) throw new ForbiddenException('Company context is required');
    return this.auth.updateSessionPolicy(actor.companyId, dto);
  }

  @ApiBearerAuth()
  @RequirePermission('security:manage')
  @Get('security-overview')
  @ApiOperation({ summary: 'Admin: every active user with role, two-step status and live sessions' })
  async securityOverview(@CurrentUser() actor: RequestUser) {
    if (!actor.companyId) throw new ForbiddenException('Company context is required');
    return this.auth.securityOverview(actor.companyId);
  }

  @ApiBearerAuth()
  // NativeOrCsrfGuard: the phone app signs its other devices out with its bearer token.
  @UseGuards(NativeOrCsrfGuard)
  @RequireStepUp()
  @AllowHrAlone()
  @Delete('sessions/:id')
  @ApiOperation({ summary: 'Revoke a specific refresh session (self or admin)' })
  async revokeSession(
    @CurrentUser() user: RequestUser,
    @Param('id', new ParseUUIDPipe()) sessionId: string,
  ) {
    // Signing out someone else's session is a security:manage action (S8b).
    const isAdmin = holdsPermission(user.permissions ?? [], 'security:manage');
    return this.auth.revokeSession({ id: user.id, companyId: user.companyId, isAdmin }, sessionId);
  }

  @ApiBearerAuth()
  @UseGuards(CsrfGuard)
  @RequirePermission('user:manage')
  @Post('users/:id/sessions/revoke-all')
  @ApiOperation({ summary: 'Admin: revoke all active sessions for a target user' })
  async adminRevokeAll(
    @CurrentUser() actor: RequestUser,
    @Param('id', new ParseUUIDPipe()) userId: string,
  ) {
    return this.auth.revokeAllForUser(userId, actor.companyId);
  }
}
