import { BadRequestException, ConflictException, ForbiddenException, Injectable, Logger, Optional, ServiceUnavailableException, UnauthorizedException } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { OnboardingStage, Prisma, RoleName, SignupIntentStatus, SignupPurpose, type SignupIntent } from '@prisma/client';
import { createHash, randomBytes, timingSafeEqual } from 'crypto';
import * as bcrypt from 'bcrypt';
import { HR_APP_CLIENT } from '../../common/auth/app-session';
import { refusal } from '../../common/auth/sign-in-refusals';
import { PrismaService } from '../../prisma/prisma.service';
import { TenantContext } from '../../common/tenant/tenant-context';
import { toBillingCycle, toSubscriptionPlan } from '../../common/plans/plan-config';
import { AuthService, type LoginContext } from './auth.service';
import { MfaService } from './mfa.service';
import { SecurityAlertsService } from './security-alerts.service';
import { AccountEmailsService } from './account-emails.service';
import { InviteService } from './invite.service';
import { GoogleIdentityService, hashOAuthValue, matchesOAuthHash, type VerifiedGoogleIdentity } from './google-identity.service';
import { tagFlowError } from './google-flow-errors';
import { sanitizeAttribution } from '../../common/onboarding/attribution';
import { MobileGoogleStartDto, OneTapDto, SignupIntentDto } from './dto/google-onboarding.dto';

const randomToken = () => randomBytes(32).toString('base64url');
const terminal = new Set<SignupIntentStatus>(['CANCELLED', 'EXPIRED', 'FAILED']);
const OAUTH_WINDOW_MS = 10 * 60_000;
const INTENT_WINDOW_MS = 60 * 60_000;

/** Phone app hand-off (mobile A8). */
const APP_BEGIN_MS = 2 * 60_000;
const APP_CODE_MS = 120_000;
/** How long a landing-page One Tap waits for the app's domain to claim it. */
export const HANDOFF_MS = 120_000;
const APP_INTENT_MS = 30 * 60_000;
export const APP_RETURN_URL = 'retailims://auth/google';
/** The HR app's addresses. Its test builds have their own, so that a phone with several of them opens the right one. */
const HR_APP_RETURN_URLS = ['softdigit-hr://auth/google', 'softdigit-hr-staging://auth/google', 'softdigit-hr-dev://auth/google'];
/** Expo Go's address for the same screen, e.g. exp://192.168.1.5:8081/--/auth/google (never in production). */
const EXPO_GO_RETURN_URL = /^exp:\/\/[A-Za-z0-9.-]+(:\d{1,5})?(\/[A-Za-z0-9._~-]+)*\/--\/auth\/google$/;
const APP_EXPIRED = 'This Google sign-in has expired. Go back and tap Continue with Google again.';

/** The attempt cannot go on, whatever the person enters now. The website reads the message, a phone app the code. */
const googleEnded = {
  badRequest: (message: string) => new BadRequestException(refusal(400, 'GOOGLE_ENDED', message)),
  unauthorized: (message: string) => new UnauthorizedException(refusal(401, 'GOOGLE_ENDED', message)),
  forbidden: (message: string) => new ForbiddenException(refusal(403, 'GOOGLE_ENDED', message)),
  conflict: (message: string) => new ConflictException(refusal(409, 'GOOGLE_ENDED', message)),
};

/** PKCE S256: base64url(SHA-256(verifier)) compared in constant time. */
function matchesChallenge(verifier: string, challenge: string) {
  const actual = Buffer.from(createHash('sha256').update(verifier).digest('base64url'));
  const expected = Buffer.from(challenge);
  return actual.length === expected.length && timingSafeEqual(actual, expected);
}

/** The app that an address goes back to, for the page in the browser tab. */
export const appNameOf = (returnUrl: string) => (HR_APP_RETURN_URLS.includes(returnUrl) ? 'HR app' : 'SoftdigitIMS app');

/** What the phone app does after it exchanged the code. */
export type AppGoogleNext = 'finish' | 'link' | 'signup-offer';

/** What the browser does next after Google answered. */
export type GoogleNext = 'finish' | 'link' | 'signup-offer' | 'linked';

type Purpose = 'signup' | 'login' | 'invite';
const PURPOSE: Record<Purpose, SignupPurpose> = { signup: SignupPurpose.SIGNUP, login: SignupPurpose.LOGIN, invite: SignupPurpose.INVITE };

/**
 * Google-first sign-up and sign-in. One identity resolver serves the redirect callback
 * and One Tap, and always respects why the round trip started:
 * - SIGNUP: a new identity becomes an owner at onboarding stage PROFILE (no workspace yet).
 * - LOGIN: a new identity is never turned into an account; the page offers sign-up.
 * - INVITE: the Google email must equal the invited email; the user joins that workspace.
 * - LINK: a signed-in password user attaches Google to their own account.
 * A matching email alone never links accounts: that needs the existing password (link()).
 */
@Injectable()
export class GoogleOnboardingService {
  private readonly logger = new Logger(GoogleOnboardingService.name);
  constructor(private readonly prisma: PrismaService, private readonly config: ConfigService,
    private readonly google: GoogleIdentityService, private readonly auth: AuthService, private readonly mfa: MfaService,
    private readonly invites: InviteService, @Optional() private readonly securityAlerts?: SecurityAlertsService,
    @Optional() private readonly accountEmails?: AccountEmailsService) {}

  private signupsEnabled() {
    // Start-up validation turns the setting into a real boolean, so it is compared as text.
    return !['false', '0'].includes(String(this.config.get('SIGNUP_ENABLED') ?? ''));
  }

  private purposeOf(dto: { purpose?: Purpose; loginOnly?: boolean }): SignupPurpose {
    if (dto.loginOnly) return SignupPurpose.LOGIN;
    return PURPOSE[dto.purpose ?? 'signup'];
  }

  private async inviteIdFor(purpose: SignupPurpose, inviteToken?: string) {
    if (purpose !== SignupPurpose.INVITE) return null;
    if (!inviteToken) throw new BadRequestException('Invitation link is missing.');
    return (await this.invites.validInviteForGoogle(inviteToken)).id;
  }

  /** Common columns of an intent; `plan` keeps the pricing preselection for the plan page. */
  private intentData(purpose: SignupPurpose, dto: { plan?: 'pro' | 'plus'; billing?: 'monthly' | 'yearly'; attribution?: unknown }) {
    return {
      purpose, loginOnly: purpose === SignupPurpose.LOGIN,
      plan: toSubscriptionPlan(dto.plan ?? 'pro'), billingCycle: toBillingCycle(dto.billing ?? 'monthly'),
      // Not a checkout: paid checkouts get their own intent with the server price.
      amountPaise: 0, pricingVersion: 'catalog-2026-01-tax-zero',
      attribution: sanitizeAttribution(dto.attribution) as Prisma.InputJsonValue | undefined,
    };
  }

  /** Redirect flow: starts a Google round trip for sign-up, sign-in or an invitation. */
  async start(dto: SignupIntentDto) {
    this.google.settings(); // Missing credentials must fail before creating an intent.
    const purpose = this.purposeOf(dto);
    if (purpose === SignupPurpose.SIGNUP && !this.signupsEnabled()) throw tagFlowError(new ForbiddenException('New signups are disabled.'), 'signup-disabled');
    const inviteId = await this.inviteIdFor(purpose, dto.inviteToken);
    const session = randomToken(), state = randomToken(), nonce = randomToken(), verifier = randomToken();
    const now = Date.now();
    await this.prisma.signupIntent.create({ data: {
      ...this.intentData(purpose, dto), inviteId,
      sessionHash: hashOAuthValue(session), stateHash: hashOAuthValue(state), nonceHash: hashOAuthValue(nonce), pkceVerifier: verifier,
      oauthExpiresAt: new Date(now + OAUTH_WINDOW_MS), expiresAt: new Date(now + INTENT_WINDOW_MS),
    } });
    return { session, authorizationUrl: this.google.authorizationUrl(state, nonce, verifier) };
  }

  /** Signed-in password user: starts a round trip that links Google to their own account. */
  async startLink(userId: string) {
    return TenantContext.runWithSystemAccess(async () => {
      this.google.settings();
      const already = await this.prisma.oAuthAccount.findUnique({ where: { userId_provider: { userId, provider: 'google' } } });
      if (already) throw new ConflictException('A Google account is already connected.');
      const session = randomToken(), state = randomToken(), nonce = randomToken(), verifier = randomToken();
      const now = Date.now();
      await this.prisma.signupIntent.create({ data: {
        ...this.intentData(SignupPurpose.LINK, {}), userId,
        sessionHash: hashOAuthValue(session), stateHash: hashOAuthValue(state), nonceHash: hashOAuthValue(nonce), pkceVerifier: verifier,
        oauthExpiresAt: new Date(now + OAUTH_WINDOW_MS), expiresAt: new Date(now + OAUTH_WINDOW_MS),
      } });
      return { session, authorizationUrl: this.google.authorizationUrl(state, nonce, verifier) };
    });
  }

  async intent(session: string | undefined) {
    if (!session) throw googleEnded.unauthorized('Your Google sign-in has ended. Start again.');
    const intent = await this.prisma.signupIntent.findUnique({ where: { sessionHash: hashOAuthValue(session) } });
    if (!intent) throw googleEnded.unauthorized('Invalid Google sign-in session.');
    if (intent.expiresAt.getTime() <= Date.now()) {
      await this.prisma.signupIntent.update({ where: { id: intent.id }, data: { status: 'EXPIRED', pkceVerifier: null } });
      throw googleEnded.unauthorized('Your Google sign-in expired. Start again.');
    }
    if (terminal.has(intent.status)) throw googleEnded.badRequest('This Google sign-in was cancelled or failed. Start again.');
    return intent;
  }

  async callback(session: string | undefined, state: string, code?: string, providerError?: string) {
    const intent = await this.intent(session);
    if (!state || !matchesOAuthHash(state, intent.stateHash) || intent.oauthExpiresAt.getTime() <= Date.now()) {
      this.logger.warn(JSON.stringify({ event: 'GOOGLE_CALLBACK_REJECTED', reason: 'STATE_OR_EXPIRY', intentId: intent.id }));
      throw new BadRequestException('Invalid or expired Google transaction.');
    }
    // Claim before exchange: a code/state pair can only be processed once, even concurrently.
    const claim = await this.prisma.signupIntent.updateMany({ where: { id: intent.id, status: 'OAUTH_PENDING' }, data: { status: providerError ? 'CANCELLED' : 'GOOGLE_AUTHENTICATED', pkceVerifier: null } });
    if (claim.count !== 1) {
      this.logger.warn(JSON.stringify({ event: 'GOOGLE_CALLBACK_REJECTED', reason: 'REPLAY', intentId: intent.id }));
      throw new ConflictException('Google callback was already processed.');
    }
    if (providerError) throw new BadRequestException('Google authentication was cancelled.');
    try {
      if (!code || !intent.pkceVerifier) throw new BadRequestException('Missing authorization code.');
      const identity = await this.google.exchange(code, intent.pkceVerifier, intent.nonceHash);
      return await this.resolve(intent, identity);
    } catch (error) {
      await this.fail(intent.id, error);
    }
  }

  /**
   * One Tap / Google button: the browser posts the ID token. The nonce came from
   * configuration() in an httpOnly cookie; it is single use because the intent it creates
   * stores its hash in a unique column, so a replayed credential cannot create a second one.
   */
  async oneTap(nonce: string | undefined, dto: OneTapDto) {
    if (!nonce) throw new BadRequestException('Your Google sign-in has ended. Start again.');
    const purpose = this.purposeOf(dto);
    if (purpose === SignupPurpose.SIGNUP && !this.signupsEnabled()) throw tagFlowError(new ForbiddenException('New signups are disabled.'), 'signup-disabled');
    const identity = await this.google.verifyCredential(dto.credential, hashOAuthValue(nonce));
    const inviteId = await this.inviteIdFor(purpose, dto.inviteToken);
    const session = randomToken();
    const now = Date.now();
    let intent: SignupIntent;
    try {
      intent = await this.prisma.signupIntent.create({ data: {
        ...this.intentData(purpose, dto), inviteId, status: 'GOOGLE_AUTHENTICATED',
        sessionHash: hashOAuthValue(session), stateHash: hashOAuthValue(`one-tap:${nonce}`), nonceHash: hashOAuthValue(nonce),
        oauthExpiresAt: new Date(now), expiresAt: new Date(now + INTENT_WINDOW_MS),
      } });
    } catch (error) {
      if (error instanceof Prisma.PrismaClientKnownRequestError && error.code === 'P2002') {
        this.logger.warn(JSON.stringify({ event: 'GOOGLE_ONE_TAP_REJECTED', reason: 'NONCE_REPLAY' }));
        throw new ConflictException('This Google sign-in was already used. Start again.');
      }
      throw error;
    }
    let next: GoogleNext;
    try {
      next = await this.resolve(intent, identity);
    } catch (error) {
      await this.fail(intent.id, error);
    }
    return { session, next: next! };
  }

  /**
   * The app's domain claims a sign-in that One Tap resolved on the landing page. The code is
   * the intent's session secret, which only the browser that ran One Tap holds (in an
   * httpOnly cookie shared by the two hosts), so a link cannot sign someone else in. Within
   * 2 minutes, once: the session is replaced by a fresh one for the app's own cookie.
   */
  async claimHandoff(code: string | undefined) {
    const intent = await this.intent(code);
    if (intent.purpose !== SignupPurpose.LOGIN || intent.createdAt.getTime() + HANDOFF_MS <= Date.now()) {
      throw new UnauthorizedException('Your Google sign-in expired. Start again.');
    }
    const session = randomToken();
    const claimed = await this.prisma.signupIntent.updateMany({ where: { id: intent.id, sessionHash: intent.sessionHash }, data: { sessionHash: hashOAuthValue(session) } });
    if (!claimed.count) throw new ConflictException('This Google sign-in was already used. Start again.');
    return session;
  }

  private async fail(intentId: string, error: unknown): Promise<never> {
    this.logger.warn(JSON.stringify({ event: 'GOOGLE_CALLBACK_REJECTED', reason: 'IDENTITY_OR_ACCOUNT', intentId }));
    await this.prisma.signupIntent.update({ where: { id: intentId }, data: { status: 'FAILED' } });
    if (error instanceof Prisma.PrismaClientKnownRequestError && error.code === 'P2002') throw new ConflictException('Account already created in another tab. Start again to sign in.');
    throw error;
  }

  /** The identity resolver. Returns what the browser does next. */
  private async resolve(intent: SignupIntent, identity: VerifiedGoogleIdentity): Promise<GoogleNext> {
    await this.prisma.signupIntent.update({ where: { id: intent.id }, data: { googleSubject: identity.subject, verifiedEmail: identity.email, profileName: identity.name, profilePicture: identity.picture } });
    const account = await this.prisma.oAuthAccount.findUnique({ where: { provider_providerSubject: { provider: 'google', providerSubject: identity.subject } }, include: { user: true } });

    if (intent.purpose === SignupPurpose.LINK) {
      if (!intent.userId) throw new BadRequestException('Sign in again to connect Google.');
      if (account && account.userId !== intent.userId) throw tagFlowError(new ConflictException('This Google account is already connected to another user.'), 'subject-taken');
      if (!account) {
        await this.prisma.oAuthAccount.create({ data: { provider: 'google', providerSubject: identity.subject, verifiedEmail: identity.email, userId: intent.userId } });
        void this.securityAlerts?.notify(intent.userId, 'google_linked', {}, { newEmail: identity.email });
      }
      await this.prisma.signupIntent.update({ where: { id: intent.id }, data: { status: 'ACCOUNT_CREATED' } });
      return 'linked';
    }

    if (account) {
      const u = account.user;
      if (!u.isActive || u.deletedAt || (u.lockedUntil && u.lockedUntil > new Date())) throw tagFlowError(new UnauthorizedException('Account is unavailable or temporarily locked.'), 'account-unavailable');
      const userId = intent.purpose === SignupPurpose.INVITE ? await this.invites.acceptWithGoogle(intent.inviteId!, identity, u.id) : u.id;
      await this.attach(intent.id, userId);
      return 'finish';
    }

    // A matching email is not authorization to link accounts. Ask for existing credentials.
    const existing = await this.prisma.user.findUnique({ where: { email: identity.email } });
    if (existing) return 'link';

    if (intent.purpose === SignupPurpose.LOGIN) return 'signup-offer';
    if (intent.purpose === SignupPurpose.INVITE) {
      await this.attach(intent.id, await this.invites.acceptWithGoogle(intent.inviteId!, identity, null));
      return 'finish';
    }
    const ownerId = await this.createOwner(identity);
    await this.attach(intent.id, ownerId);
    void this.accountEmails?.welcome(ownerId, 'google');
    return 'finish';
  }

  private async attach(intentId: string, userId: string) {
    await this.prisma.signupIntent.update({ where: { id: intentId }, data: { userId, status: 'ACCOUNT_CREATED' } });
  }

  /** A new Google sign-up: an owner with no workspace yet, at onboarding stage PROFILE. */
  private async createOwner(identity: VerifiedGoogleIdentity) {
    if (!this.signupsEnabled()) throw tagFlowError(new ForbiddenException('New signups are disabled.'), 'signup-disabled');
    const role = await this.prisma.role.findFirst({ where: { name: RoleName.OWNER } });
    if (!role) throw new ServiceUnavailableException('System roles are not initialized.');
    const passwordHash = await bcrypt.hash(randomToken(), 12); // No usable local password for Google-only identities.
    return this.prisma.$transaction(async tx => {
      const user = await tx.user.create({ data: { name: identity.name, email: identity.email, avatarUrl: identity.picture, passwordHash, roleId: role.id, onboardingStage: OnboardingStage.PROFILE } });
      await tx.oAuthAccount.create({ data: { provider: 'google', providerSubject: identity.subject, verifiedEmail: identity.email, userId: user.id } });
      return user.id;
    });
  }

  // ── Phone app hand-off (mobile A8) ────────────────────────────────────────────────────────
  // The phone starts the round trip (startApp), the secure browser tab opens a single-use begin
  // link (beginApp → Google → the existing callback), the callback hands a one-time code back to
  // the app (issueAppCode), and the phone exchanges it with its PKCE secret from the same phone
  // (exchangeApp). After that the phone holds a ticket — the intent's session secret, which the
  // browser never sees — for the password-link, sign-up and finish steps. Account rules are the
  // web's (resolve()); the web flow never sets the app columns.

  /** Whether Google sign-in is configured (the phone shows its button only then). */
  available(): boolean {
    try { this.google.settings(); return true; } catch { return false; }
  }

  /** Each app gets the code only at its own address. */
  appReturnUrlAllowed(url: string, client?: string | null): boolean {
    if (client === HR_APP_CLIENT) return HR_APP_RETURN_URLS.includes(url);
    if (url === APP_RETURN_URL) return true;
    return this.config.get<string>('NODE_ENV') !== 'production' && EXPO_GO_RETURN_URL.test(url);
  }

  async startApp(dto: MobileGoogleStartDto, deviceId: string, client?: string | null) {
    const cfg = this.google.settings();
    if (!this.appReturnUrlAllowed(dto.returnUrl, client)) throw new BadRequestException('This app address is not allowed.');
    const purpose = dto.purpose === 'signup' ? SignupPurpose.SIGNUP : dto.purpose === 'invite' ? SignupPurpose.INVITE : SignupPurpose.LOGIN;
    if (purpose === SignupPurpose.SIGNUP && !this.signupsEnabled()) throw tagFlowError(new ForbiddenException('New signups are disabled.'), 'signup-disabled');
    // An invitation (mobile A9): checked now, accepted after Google with the website's rules.
    const inviteId = await this.inviteIdFor(purpose, dto.inviteToken);
    const begin = randomToken();
    const now = Date.now();
    const beginExpiresAt = new Date(now + APP_BEGIN_MS);
    // State, nonce and Google's PKCE secret are made when the tab opens the begin link.
    await this.prisma.signupIntent.create({ data: {
      ...this.intentData(purpose, {}), inviteId,
      sessionHash: hashOAuthValue(randomToken()), stateHash: hashOAuthValue(randomToken()), nonceHash: hashOAuthValue(randomToken()),
      oauthExpiresAt: new Date(now + OAUTH_WINDOW_MS), expiresAt: new Date(now + APP_INTENT_MS),
      appDeviceId: deviceId, appCodeChallenge: dto.codeChallenge, appReturnUrl: dto.returnUrl,
      appBeginTokenHash: hashOAuthValue(begin), appBeginExpiresAt: beginExpiresAt,
    } });
    const beginUrl = `${new URL(cfg.redirectUri).origin}/api/v1/auth/onboarding/app/begin?token=${begin}`;
    return { beginUrl, expiresAt: beginExpiresAt.toISOString() };
  }

  /**
   * Connect Google to the signed-in account from the phone app (mobile A11): the same hand-off,
   * with the LINK purpose. The callback links the Google identity and sends the tab back with
   * `?linked=1`; nothing is exchanged afterwards, because no sign-in is issued.
   */
  async startAppLink(userId: string, returnUrl: string, deviceId: string) {
    const cfg = this.google.settings();
    if (!this.appReturnUrlAllowed(returnUrl)) throw new BadRequestException('This app address is not allowed.');
    const already = await TenantContext.runWithSystemAccess(() => this.prisma.oAuthAccount.findUnique({ where: { userId_provider: { userId, provider: 'google' } } }));
    if (already) throw new ConflictException('A Google account is already connected.');
    const begin = randomToken();
    const now = Date.now();
    const beginExpiresAt = new Date(now + APP_BEGIN_MS);
    await TenantContext.runWithSystemAccess(() => this.prisma.signupIntent.create({ data: {
      ...this.intentData(SignupPurpose.LINK, {}), userId,
      sessionHash: hashOAuthValue(randomToken()), stateHash: hashOAuthValue(randomToken()), nonceHash: hashOAuthValue(randomToken()),
      oauthExpiresAt: new Date(now + OAUTH_WINDOW_MS), expiresAt: new Date(now + OAUTH_WINDOW_MS),
      appDeviceId: deviceId, appReturnUrl: returnUrl,
      appBeginTokenHash: hashOAuthValue(begin), appBeginExpiresAt: beginExpiresAt,
    } }));
    return { beginUrl: `${new URL(cfg.redirectUri).origin}/api/v1/auth/onboarding/app/begin?token=${begin}`, expiresAt: beginExpiresAt.toISOString() };
  }

  /** The browser tab opened the begin link: once, within 2 minutes. Returns the tab's session and Google's address. */
  async beginApp(token: string | undefined) {
    const expired = () => new BadRequestException('This sign-in link has expired. Go back to the app and try again.');
    if (!token || token.length > 64) throw expired();
    const intent = await this.prisma.signupIntent.findUnique({ where: { appBeginTokenHash: hashOAuthValue(token) } });
    if (!intent || !intent.appBeginExpiresAt || intent.appBeginExpiresAt.getTime() <= Date.now() || intent.status !== 'OAUTH_PENDING') throw expired();
    const session = randomToken(), state = randomToken(), nonce = randomToken(), verifier = randomToken();
    const claimed = await this.prisma.signupIntent.updateMany({
      where: { id: intent.id, appBeginTokenHash: hashOAuthValue(token), status: 'OAUTH_PENDING' },
      data: { appBeginTokenHash: null, sessionHash: hashOAuthValue(session), stateHash: hashOAuthValue(state), nonceHash: hashOAuthValue(nonce), pkceVerifier: verifier, oauthExpiresAt: new Date(Date.now() + OAUTH_WINDOW_MS) },
    });
    if (!claimed.count) throw expired();
    return { session, authorizationUrl: this.google.authorizationUrl(state, nonce, verifier) };
  }

  /**
   * After the callback resolved a phone attempt: a one-time code for the app (120 s). The tab's
   * session secret is replaced, so the browser cannot finish the sign-in itself.
   */
  async issueAppCode(intentId: string) {
    const code = randomToken();
    await this.prisma.signupIntent.update({ where: { id: intentId }, data: {
      appCodeHash: hashOAuthValue(code), appCodeExpiresAt: new Date(Date.now() + APP_CODE_MS), sessionHash: hashOAuthValue(randomToken()),
    } });
    return code;
  }

  /** The phone presents the code and its secret, from the phone that started. Used once. */
  async exchangeApp(code: string, verifier: string, deviceId: string) {
    const intent = await this.prisma.signupIntent.findUnique({ where: { appCodeHash: hashOAuthValue(code) } });
    if (!intent || !intent.appCodeExpiresAt || intent.appCodeExpiresAt.getTime() <= Date.now()
      || intent.appDeviceId !== deviceId || !intent.appCodeChallenge || !matchesChallenge(verifier, intent.appCodeChallenge)) {
      this.logger.warn(JSON.stringify({ event: 'GOOGLE_APP_EXCHANGE_REJECTED', intentId: intent?.id ?? null }));
      throw googleEnded.badRequest(APP_EXPIRED);
    }
    const ticket = randomToken();
    const claimed = await this.prisma.signupIntent.updateMany({ where: { id: intent.id, appCodeHash: hashOAuthValue(code) }, data: { appCodeHash: null, sessionHash: hashOAuthValue(ticket) } });
    if (!claimed.count) throw googleEnded.badRequest(APP_EXPIRED);
    const current = await this.intent(ticket);
    let next: AppGoogleNext;
    if (current.userId && current.status === 'ACCOUNT_CREATED') next = 'finish';
    else if (current.verifiedEmail && await this.prisma.user.findUnique({ where: { email: current.verifiedEmail }, select: { id: true } })) next = 'link';
    else next = 'signup-offer';
    return {
      ticket, next, signupAvailable: this.signupsEnabled(),
      user: current.verifiedEmail ? { name: current.profileName, email: current.verifiedEmail, picture: current.profilePicture } : null,
    };
  }

  /** A ticket is good only on the phone that started the attempt. */
  private async appIntent(ticket: string, deviceId: string | null | undefined) {
    const intent = await this.intent(ticket);
    if (!intent.appDeviceId || intent.appDeviceId !== deviceId) throw googleEnded.unauthorized(APP_EXPIRED);
    return intent;
  }

  /** Signs the resolved user in on the phone (tokens, or the authenticator step). */
  async finishApp(ticket: string, ctx: LoginContext) {
    const intent = await this.appIntent(ticket, ctx.deviceId);
    const result = await this.finish(ticket, ctx);
    return { userId: intent.userId!, result };
  }

  /** Same email, Google not connected: the password once connects Google, then signs in. */
  async linkApp(ticket: string, password: string, ctx: LoginContext) {
    await this.appIntent(ticket, ctx.deviceId);
    await this.link(ticket, password, ctx);
    return this.finishApp(ticket, ctx);
  }

  /** Sign-in found no account and the person chose to create one with this Google account. */
  async confirmSignupApp(ticket: string, ctx: LoginContext) {
    await this.appIntent(ticket, ctx.deviceId);
    await this.confirmSignup(ticket);
    return this.finishApp(ticket, ctx);
  }

  /** LOGIN found no account: the person chose "Create an account with this Google account". */
  async confirmSignup(session: string | undefined) {
    const intent = await this.intent(session);
    if (intent.purpose !== SignupPurpose.LOGIN || intent.status !== 'GOOGLE_AUTHENTICATED' || intent.userId || !intent.googleSubject || !intent.verifiedEmail) {
      throw new BadRequestException('Sign-up is not available for this Google sign-in. Start again.');
    }
    if (await this.prisma.user.findUnique({ where: { email: intent.verifiedEmail } })) throw new ConflictException('An account already uses this email. Sign in instead.');
    // Claim the conversion so two clicks cannot create two users.
    const claimed = await this.prisma.signupIntent.updateMany({ where: { id: intent.id, purpose: SignupPurpose.LOGIN, userId: null }, data: { purpose: SignupPurpose.SIGNUP, loginOnly: false } });
    if (claimed.count !== 1) throw new ConflictException('Sign-up already processed.');
    try {
      const userId = await this.createOwner({ subject: intent.googleSubject, email: intent.verifiedEmail, name: intent.profileName ?? 'Workspace owner', picture: intent.profilePicture });
      await this.attach(intent.id, userId);
    } catch (error) {
      await this.fail(intent.id, error);
    }
  }

  /** Same email, no Google link: prove ownership with the existing password, then link. */
  async link(session: string | undefined, password: string, ctx: LoginContext) {
    const intent = await this.intent(session);
    if (intent.status !== 'GOOGLE_AUTHENTICATED' || intent.userId || !intent.verifiedEmail || !intent.googleSubject || intent.purpose === SignupPurpose.LINK) throw googleEnded.badRequest('Account linking is unavailable.');
    const reserved = await this.prisma.signupIntent.updateMany({ where: { id: intent.id, linkAttempts: { lt: 5 } }, data: { linkAttempts: { increment: 1 } } });
    if (!reserved.count) throw googleEnded.forbidden('Too many attempts. Start again or use account recovery.');
    const user = await this.auth.validateCredentials({ email: intent.verifiedEmail, password }, ctx);
    // Serialize linking and recheck the intent so concurrent attempts cannot replace an identity.
    await this.prisma.$transaction(async tx => {
      const claimed = await tx.signupIntent.updateMany({ where: { id: intent.id, userId: null, status: 'GOOGLE_AUTHENTICATED' }, data: { userId: user.id, status: 'ACCOUNT_CREATED' } });
      if (!claimed.count) throw googleEnded.conflict('Account linking already processed.');
      await tx.oAuthAccount.create({ data: { provider: 'google', providerSubject: intent.googleSubject!, verifiedEmail: intent.verifiedEmail!, userId: user.id } });
    });
    void this.securityAlerts?.notify(user.id, 'google_linked', { ip: ctx.ip, userAgent: ctx.userAgent, deviceName: ctx.deviceName, deviceKey: ctx.deviceId ?? ctx.userAgent }, { newEmail: intent.verifiedEmail ?? undefined });
    if (intent.purpose === SignupPurpose.INVITE) {
      await this.invites.acceptWithGoogle(intent.inviteId!, { subject: intent.googleSubject, email: intent.verifiedEmail, name: intent.profileName ?? user.email, picture: intent.profilePicture }, user.id);
    }
  }

  /** What the continuation page shows after the redirect callback. */
  async snapshot(session: string | undefined) {
    const intent = await this.intent(session);
    let next: GoogleNext;
    if (intent.purpose === SignupPurpose.LINK) next = 'linked';
    else if (intent.userId) next = 'finish';
    else if (intent.verifiedEmail && await this.prisma.user.findUnique({ where: { email: intent.verifiedEmail }, select: { id: true } })) next = 'link';
    else next = 'signup-offer';
    return {
      purpose: intent.purpose, next,
      user: intent.verifiedEmail ? { name: intent.profileName, email: intent.verifiedEmail, picture: intent.profilePicture } : null,
    };
  }

  /**
   * Signs the resolved user in, once per intent. An account with two-step verification on
   * always gets the authenticator challenge (verified by /auth/mfa/login/verify), whichever
   * Google path it came from; otherwise Google alone opens a session, limited by the
   * user's onboarding stage.
   */
  async finish(session: string | undefined, ctx: LoginContext) {
    const intent = await this.intent(session);
    if (!intent.userId || intent.status !== 'ACCOUNT_CREATED' || intent.purpose === SignupPurpose.LINK) throw googleEnded.badRequest('Finish Google sign-in first.');
    // Claim before issuing a session: concurrent/replayed completion cannot issue twice.
    const claimed = await this.prisma.signupIntent.updateMany({ where: { id: intent.id, sessionHash: intent.sessionHash }, data: { sessionHash: hashOAuthValue(randomToken()) } });
    if (!claimed.count) throw googleEnded.conflict('Sign-in already processed. Sign in to continue.');
    return this.signIn(intent.userId, ctx);
  }

  async signIn(userId: string, ctx: LoginContext) {
    const user = await this.prisma.user.findUnique({ where: { id: userId } });
    if (!user?.isActive || user.deletedAt) throw new UnauthorizedException('Account unavailable.');
    if (user.mfaEnabled) return this.mfa.createLoginChallenge(user.id, user.email, ctx);
    const result = await this.auth.issueSessionForUser(user.id, { ...ctx, method: 'google' });
    return { ...result, mfaRequired: false as const };
  }
}
