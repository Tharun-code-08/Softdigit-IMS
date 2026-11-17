import { BadRequestException, ConflictException, ForbiddenException, Injectable, Logger, ServiceUnavailableException, UnauthorizedException } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { OnboardingStage, Prisma, RoleName, SignupIntentStatus, SignupPurpose, type SignupIntent } from '@prisma/client';
import { randomBytes } from 'crypto';
import * as bcrypt from 'bcrypt';
import { PrismaService } from '../../prisma/prisma.service';
import { TenantContext } from '../../common/tenant/tenant-context';
import { toBillingCycle, toSubscriptionPlan } from '../../common/plans/plan-config';
import { AuthService, type LoginContext } from './auth.service';
import { MfaService } from './mfa.service';
import { InviteService } from './invite.service';
import { GoogleIdentityService, hashOAuthValue, matchesOAuthHash, type VerifiedGoogleIdentity } from './google-identity.service';
import { tagFlowError } from './google-flow-errors';
import { sanitizeAttribution } from '../../common/onboarding/attribution';
import { OneTapDto, SignupIntentDto } from './dto/google-onboarding.dto';

const randomToken = () => randomBytes(32).toString('base64url');
const terminal = new Set<SignupIntentStatus>(['CANCELLED', 'EXPIRED', 'FAILED']);
const OAUTH_WINDOW_MS = 10 * 60_000;
const INTENT_WINDOW_MS = 60 * 60_000;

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
    private readonly invites: InviteService) {}

  private signupsEnabled() {
    return !['false', '0'].includes(this.config.get<string>('SIGNUP_ENABLED') ?? '');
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
    if (!session) throw new UnauthorizedException('Your Google sign-in has ended. Start again.');
    const intent = await this.prisma.signupIntent.findUnique({ where: { sessionHash: hashOAuthValue(session) } });
    if (!intent) throw new UnauthorizedException('Invalid Google sign-in session.');
    if (intent.expiresAt.getTime() <= Date.now()) {
      await this.prisma.signupIntent.update({ where: { id: intent.id }, data: { status: 'EXPIRED', pkceVerifier: null } });
      throw new UnauthorizedException('Your Google sign-in expired. Start again.');
    }
    if (terminal.has(intent.status)) throw new BadRequestException('This Google sign-in was cancelled or failed. Start again.');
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
      if (!account) await this.prisma.oAuthAccount.create({ data: { provider: 'google', providerSubject: identity.subject, verifiedEmail: identity.email, userId: intent.userId } });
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
    await this.attach(intent.id, await this.createOwner(identity));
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
    if (intent.status !== 'GOOGLE_AUTHENTICATED' || intent.userId || !intent.verifiedEmail || !intent.googleSubject || intent.purpose === SignupPurpose.LINK) throw new BadRequestException('Account linking is unavailable.');
    const reserved = await this.prisma.signupIntent.updateMany({ where: { id: intent.id, linkAttempts: { lt: 5 } }, data: { linkAttempts: { increment: 1 } } });
    if (!reserved.count) throw new ForbiddenException('Too many attempts. Start again or use account recovery.');
    const user = await this.auth.validateCredentials({ email: intent.verifiedEmail, password }, ctx);
    // Serialize linking and recheck the intent so concurrent attempts cannot replace an identity.
    await this.prisma.$transaction(async tx => {
      const claimed = await tx.signupIntent.updateMany({ where: { id: intent.id, userId: null, status: 'GOOGLE_AUTHENTICATED' }, data: { userId: user.id, status: 'ACCOUNT_CREATED' } });
      if (!claimed.count) throw new ConflictException('Account linking already processed.');
      await tx.oAuthAccount.create({ data: { provider: 'google', providerSubject: intent.googleSubject!, verifiedEmail: intent.verifiedEmail!, userId: user.id } });
    });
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
    if (!intent.userId || intent.status !== 'ACCOUNT_CREATED' || intent.purpose === SignupPurpose.LINK) throw new BadRequestException('Finish Google sign-in first.');
    // Claim before issuing a session: concurrent/replayed completion cannot issue twice.
    const claimed = await this.prisma.signupIntent.updateMany({ where: { id: intent.id, sessionHash: intent.sessionHash }, data: { sessionHash: hashOAuthValue(randomToken()) } });
    if (!claimed.count) throw new ConflictException('Sign-in already processed. Sign in to continue.');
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
