import { BadRequestException, ConflictException, ForbiddenException, Injectable, Logger, ServiceUnavailableException } from '@nestjs/common';
import { createDefaultLocation } from '../shops/default-location';
import { uniqueCompanyCode } from '../../common/company/company-code';
import { ConfigService } from '@nestjs/config';
import { MembershipStatus, OnboardingStage, Prisma, RoleName, SignupPurpose, SubscriptionPlan, SubscriptionStatus } from '@prisma/client';
import { LAST_USED_FIRST } from '../../common/auth/company-members';
import { randomBytes } from 'crypto';
import { PrismaService } from '../../prisma/prisma.service';
import { TenantContext } from '../../common/tenant/tenant-context';
import type { RequestUser } from '../../common/types/request-user';
import { verifyTurnstile } from '../../common/security/turnstile';
import { isPhoneAppRequest } from '../../common/context/phone-app-request';
import { OtpService } from '../../common/otp/otp.service';
import { maskPhone, toE164 } from '../../common/otp/phone';
import { sanitizeAttribution } from '../../common/onboarding/attribution';
import { toBillingCycle, toSubscriptionPlan, trialEndDate } from '../../common/plans/plan-config';
import { hashOAuthValue } from '../auth/google-identity.service';
import type { LoginContext } from '../auth/auth.service';
import { normalizeBillingDetails } from '../billing/billing-details';
import { BillingQuoteService } from '../billing/billing-quote.service';
import { OnboardingBillingService } from '../billing/onboarding-billing.service';
import { CouponService } from '../coupons/coupon.service';
import { LifecycleOrchestratorService } from '../subscription-lifecycle/lifecycle-orchestrator.service';
import { TrialGoogleDto, TrialStartDto, TrialVerifiedPhoneDto, TrialVerifyDto, WelcomeCheckoutDto, WelcomeProfileDto, WelcomeQuoteDto } from './dto/welcome.dto';

const CHECKOUT_WINDOW_MS = 24 * 3600_000;
const OPEN_CHECKOUT = ['CHECKOUT_PENDING', 'PAYMENT_PENDING'] as const;
const token = () => randomBytes(32).toString('base64url');
type Tx = Prisma.TransactionClient;
/**
 * The words of a trial refusal. The phone app sells nothing and may only say where plans are bought, so it gets its own
 * sentence; the website keeps its words.
 */
const refusalWords = (website: string, phoneApp: string) => (isPhoneAppRequest() ? phoneApp : website);

/**
 * After Google sign-up: optional "about you" (PROFILE), then a plan (PLAN), then DONE.
 * The workspace is created only when a plan is chosen: a trial creates it active; a paid
 * plan creates it suspended and OnboardingBillingService activates it after server-side
 * payment verification. A user here has no company yet, so the rows this touches
 * (survey, phone codes, trial claims, signup intents, the new company) are written with
 * system access; every query is keyed by the signed-in user's id.
 */
@Injectable()
export class WelcomeService {
  private readonly logger = new Logger(WelcomeService.name);
  constructor(private readonly prisma: PrismaService, private readonly config: ConfigService, private readonly otp: OtpService,
    private readonly billing: OnboardingBillingService, private readonly lifecycle: LifecycleOrchestratorService,
    private readonly coupons: CouponService, private readonly quotes: BillingQuoteService) {}

  private system<T>(fn: () => Promise<T>) { return TenantContext.runWithSystemAccess(fn); }

  /**
   * The person, with the workspace they already have, if any: their most recently used
   * active membership (a placeholder left by the old paid flow, or a company they joined).
   */
  private async loadUser(userId: string, tx: Tx | PrismaService = this.prisma) {
    const user = await tx.user.findUnique({ where: { id: userId }, include: { role: true } });
    if (!user?.isActive || user.deletedAt) throw new ForbiddenException('Account unavailable.');
    const membership = await tx.companyMembership.findFirst({
      where: { userId, status: MembershipStatus.ACTIVE },
      orderBy: LAST_USED_FIRST,
      include: { company: true, role: true },
    });
    return { ...user, workspace: membership ? { company: membership.company, role: membership.role } : null };
  }

  /** Only the person creating the workspace chooses its plan; the survey never decides this. */
  private assertCreator(user: { role: { name: RoleName } }) {
    if (user.role.name !== RoleName.OWNER && user.role.name !== RoleName.ADMIN) throw new ForbiddenException('Ask your workspace administrator to choose a plan.');
  }

  private assertStage(user: { onboardingStage: OnboardingStage }, ...stages: OnboardingStage[]) {
    if (!stages.includes(user.onboardingStage)) throw new BadRequestException('This step is not available any more. Reload to continue.');
  }

  /** "About you": saves the answers (or the skip) and moves on to the plan step. */
  async saveProfile(actor: RequestUser, dto: WelcomeProfileDto) {
    return this.system(async () => {
      const user = await this.loadUser(actor.id);
      this.assertStage(user, OnboardingStage.PROFILE, OnboardingStage.PLAN);
      const answers = dto.skip ? { jobRole: null, businessSize: null, source: null, sourceOther: null, skippedAt: new Date() } : {
        jobRole: dto.jobRole ?? null, businessSize: dto.businessSize ?? null, source: dto.source ?? null,
        sourceOther: dto.source === 'other' ? dto.sourceOther?.trim().slice(0, 120) || null : null, skippedAt: null,
      };
      const attribution = sanitizeAttribution(dto.attribution) as Prisma.InputJsonValue | undefined;
      await this.prisma.signupSurvey.upsert({
        where: { userId: user.id },
        create: { userId: user.id, ...answers, attribution },
        update: { ...answers, ...(attribution ? { attribution } : {}) },
      });
      await this.prisma.user.updateMany({ where: { id: user.id, onboardingStage: OnboardingStage.PROFILE }, data: { onboardingStage: OnboardingStage.PLAN } });
      return { stage: OnboardingStage.PLAN };
    });
  }

  /** Everything the plan page needs, including a checkout to resume. */
  async snapshot(actor: RequestUser) {
    return this.system(async () => {
      const user = await this.loadUser(actor.id);
      const [claim, checkout, preselect, google, termsAccepted] = await Promise.all([
        this.prisma.trialClaim.findUnique({ where: { userId: user.id } }),
        this.openCheckout(user.id),
        this.prisma.signupIntent.findFirst({ where: { userId: user.id, purpose: SignupPurpose.SIGNUP, amountPaise: 0 }, orderBy: { createdAt: 'desc' }, select: { plan: true, billingCycle: true } }),
        this.googleAccount(user.id),
        this.acceptedCurrentTerms(user.id),
      ]);
      const hadTrial = Boolean(claim || user.workspace?.company.trialStartsAt || user.workspace?.company.paidActivatedAt);
      const method = this.trialMethod(Boolean(google));
      // A number the account already proved (phone app sign-up, Settings) is enough for the trial:
      // no second code (POST welcome/trial/verified-phone). Older clients keep using `method`.
      const phoneVerified = Boolean(user.phoneE164 && user.phoneVerifiedAt);
      return {
        stage: user.onboardingStage,
        firstName: user.name.split(/\s+/)[0] || user.name,
        // Accepted at sign-up (same terms and privacy versions): the trial does not ask again.
        termsAccepted,
        trial: {
          available: method !== null || phoneVerified, method, testMode: method === 'phone' && this.otp.isTestMode(), eligible: !hadTrial,
          phoneVerified, phoneMasked: phoneVerified ? maskPhone(user.phoneE164!) : null,
        },
        preselect: preselect && preselect.plan !== SubscriptionPlan.TRIAL ? { plan: preselect.plan.toLowerCase(), billing: preselect.billingCycle.toLowerCase() } : null,
        pendingCheckout: checkout ? { plan: checkout.plan.toLowerCase(), billing: checkout.billingCycle.toLowerCase(), amountPaise: checkout.amountPaise, status: checkout.status, hasOrder: Boolean(checkout.orderId), couponCode: checkout.coupon?.code ?? null } : null,
      };
    });
  }

  private openCheckout(userId: string, tx: Tx | PrismaService = this.prisma) {
    return tx.signupIntent.findFirst({
      where: { userId, purpose: SignupPurpose.SIGNUP, amountPaise: { gt: 0 }, status: { in: [...OPEN_CHECKOUT] }, expiresAt: { gt: new Date() } },
      orderBy: { createdAt: 'desc' },
      include: { coupon: { select: { code: true } } },
    });
  }

  /** Whether the person already accepted the current terms and privacy policy (at sign-up, say). */
  private async acceptedCurrentTerms(userId: string): Promise<boolean> {
    const consent = await this.prisma.userConsent.findFirst({
      where: { userId, termsVersion: this.config.get<string>('TERMS_VERSION', '1.0'), privacyPolicyVersion: this.config.get<string>('PRIVACY_POLICY_VERSION', '1.0') },
      select: { id: true },
    });
    return Boolean(consent);
  }

  /** The trial needs the terms accepted: now, or already (the same versions, at sign-up). */
  private async assertTermsAccepted(userId: string, agreedNow: boolean | undefined) {
    if (agreedNow === true) return;
    if (await this.system(() => this.acceptedCurrentTerms(userId))) return;
    throw new BadRequestException('Accept the terms and privacy policy to start the trial.');
  }

  private googleAccount(userId: string) {
    return this.prisma.oAuthAccount.findUnique({ where: { userId_provider: { userId, provider: 'google' } }, select: { providerSubject: true } });
  }

  /**
   * How a trial is proven: a verified phone when an SMS provider is configured (the stronger
   * check), otherwise the verified Google account the person signed up with. One trial per
   * phone and one per Google account: both are unique in trial_claims.
   */
  private trialMethod(hasGoogle: boolean): 'phone' | 'google' | null {
    if (this.otp.available()) return 'phone';
    return hasGoogle ? 'google' : null;
  }

  private trialPhone(mobile: string) {
    const phone = toE164(mobile);
    if (!phone) throw new BadRequestException('Enter a valid mobile number.');
    return phone;
  }

  /**
   * Trial, step 1: captcha, eligibility, then a code to the phone. `withoutCaptchaFrom`: the network address of a
   * request that cannot show the captcha; the code is then limited by that address too.
   */
  async startTrial(actor: RequestUser, dto: TrialStartDto, opts: { withoutCaptchaFrom?: string } = {}) {
    const from = opts.withoutCaptchaFrom;
    if (!this.otp.available()) {
      throw new ServiceUnavailableException(
        refusalWords(
          'The free trial is not available yet. Choose Pro or Plus, or try again later.',
          'The free trial is not available yet. Try again later. Plans are bought on our website.',
        ),
      );
    }
    if (from === undefined) await verifyTurnstile(this.config, dto.turnstileToken);
    const phone = this.trialPhone(dto.mobile);
    return this.system(async () => {
      const user = await this.loadUser(actor.id);
      this.assertCreator(user);
      this.assertStage(user, OnboardingStage.PROFILE, OnboardingStage.PLAN);
      // Friendly early answer; the unique indexes on trial_claims are the real guard.
      const used = await this.prisma.trialClaim.findFirst({ where: { OR: [{ userId: user.id }, { phoneE164: phone }] } });
      if (used || user.workspace?.company.trialStartsAt) {
        const own = used?.userId === user.id || !used;
        throw new ConflictException(
          own
            ? refusalWords('You have already used your free trial. Choose Pro or Plus to continue.', 'You have already used your free trial. Plans are bought on our website.')
            : 'This phone number has already been used for a free trial.',
        );
      }
      const sent = await (from === undefined ? this.otp.sendVerification(user.id, phone, 'TRIAL') : this.otp.sendVerification(user.id, phone, 'TRIAL', 'sms', from));
      return { phoneMasked: maskPhone(phone), expiresAt: sent.expiresAt.toISOString(), testMode: this.otp.isTestMode() };
    });
  }

  /**
   * Trial, step 2: the code, then the workspace and the trial in one transaction. The
   * trial_claims row (unique phone, user and company) makes the database refuse a second
   * trial even when two accounts verify the same phone at the same moment. Repeating the
   * call after success creates nothing.
   */
  async verifyTrial(actor: RequestUser, dto: TrialVerifyDto, ctx: LoginContext) {
    const phone = this.trialPhone(dto.mobile);
    const done = await this.system(async () => this.prisma.trialClaim.findUnique({ where: { userId: actor.id } }));
    if (done) return { stage: OnboardingStage.DONE, companyId: done.companyId };
    await this.otp.verifyVerification(actor.id, phone, 'TRIAL', dto.code);
    return this.claimTrial(actor, { phoneE164: phone }, dto.marketingOptIn === true, ctx);
  }

  /**
   * Trial with the number the account already verified (mobile roadmap P6): the same one-trial-
   * per-number rule as a fresh code (trial_claims.phone_e164 is unique), without sending one.
   * Repeating the call after success creates nothing.
   */
  async verifiedPhoneTrial(actor: RequestUser, dto: TrialVerifiedPhoneDto, ctx: LoginContext) {
    const [done, user] = await this.system(async () => Promise.all([
      this.prisma.trialClaim.findUnique({ where: { userId: actor.id } }),
      this.prisma.user.findUnique({ where: { id: actor.id }, select: { phoneE164: true, phoneVerifiedAt: true } }),
    ]));
    if (done) return { stage: OnboardingStage.DONE, companyId: done.companyId };
    await this.assertTermsAccepted(actor.id, dto.agreedToTerms);
    if (!user?.phoneE164 || !user.phoneVerifiedAt) throw new BadRequestException('Verify your mobile number to start the free trial.');
    const used = await this.system(async () => this.prisma.trialClaim.findUnique({ where: { phoneE164: user.phoneE164! } }));
    if (used) throw new ConflictException('This phone number has already been used for a free trial.');
    return this.claimTrial(actor, { phoneE164: user.phoneE164 }, dto.marketingOptIn === true, ctx);
  }

  /**
   * Trial without an SMS provider: the verified Google account the person signed up with is
   * the proof, so each Google account gets one trial (unique in trial_claims). Refused when a
   * phone check is available, and for accounts that never linked Google. Repeating the call
   * after success creates nothing.
   */
  async googleTrial(actor: RequestUser, dto: TrialGoogleDto, ctx: LoginContext, opts: { skipCaptcha?: boolean } = {}) {
    const [done, google] = await this.system(async () => Promise.all([
      this.prisma.trialClaim.findUnique({ where: { userId: actor.id } }),
      this.googleAccount(actor.id),
    ]));
    if (done) return { stage: OnboardingStage.DONE, companyId: done.companyId };
    if (this.otp.available()) throw new BadRequestException('Verify your mobile number to start the free trial.');
    if (!opts.skipCaptcha) await verifyTurnstile(this.config, dto.turnstileToken);
    if (!google) {
      throw new ForbiddenException(
        refusalWords('Sign in with Google to start the free trial, or choose Pro or Plus.', 'Sign in with Google to start the free trial. Plans are bought on our website.'),
      );
    }
    return this.claimTrial(actor, { googleSubject: google.providerSubject }, dto.marketingOptIn === true, ctx);
  }

  /**
   * The workspace and the trial in one transaction. The trial_claims row (unique phone or
   * Google account, user and company) makes the database refuse a second trial even when two
   * requests race.
   */
  private async claimTrial(actor: RequestUser, proof: { phoneE164: string } | { googleSubject: string }, marketingOptIn: boolean, ctx: LoginContext) {
    const phone = 'phoneE164' in proof ? proof.phoneE164 : null;
    const now = new Date();
    // A new trial is 15 days under the 2027 pricing rules and 7 before them (the switch's default for everyone new).
    const newPricing = await this.quotes.newRulesFor(null);
    const result = await this.system(async () => {
      try {
        return await this.prisma.$transaction(async tx => {
          await tx.$queryRaw`SELECT id FROM users WHERE id = ${actor.id}::uuid FOR UPDATE`;
          // A concurrent request that won the lock already started this user's trial: same answer.
          const claimed = await tx.trialClaim.findUnique({ where: { userId: actor.id } });
          if (claimed) return { companyId: claimed.companyId, alreadyClaimed: true as const };
          const user = await this.loadUser(actor.id, tx);
          this.assertCreator(user);
          this.assertStage(user, OnboardingStage.PROFILE, OnboardingStage.PLAN);
          const trial = { subscriptionPlan: SubscriptionPlan.TRIAL, subscriptionStatus: SubscriptionStatus.ACTIVE, billingCycle: null, trialStartsAt: now, trialEndsAt: trialEndDate(now, newPricing), subscriptionEndsAt: null };
          const company = await this.ensureWorkspace(tx, user, trial);
          await tx.trialClaim.create({ data: { ...proof, userId: user.id, companyId: company.id } });
          if (phone) await tx.shop.updateMany({ where: { companyId: company.id, mobile: '' }, data: { mobile: phone } });
          await this.recordConsent(tx, user.id, marketingOptIn, ctx);
          await tx.user.update({ where: { id: user.id }, data: { onboardingStage: OnboardingStage.DONE, onboardingRequired: false } });
          return { companyId: company.id, companyName: company.companyName, email: user.email };
        });
      } catch (error) {
        if (error instanceof Prisma.PrismaClientKnownRequestError && error.code === 'P2002') {
          throw new ConflictException(
            phone
              ? 'This phone number has already been used for a free trial.'
              : refusalWords(
                  'This Google account has already been used for a free trial. Choose Pro or Plus to continue.',
                  'This Google account has already been used for a free trial. Plans are bought on our website.',
                ),
          );
        }
        throw error;
      }
    });
    if ('alreadyClaimed' in result) return { stage: OnboardingStage.DONE, companyId: result.companyId };
    if (phone) await this.addTrialNumber(actor.id, phone);
    await this.lifecycle.onTrialStarted({ companyId: result.companyId, ownerEmail: result.email, companyName: result.companyName })
      .catch(() => this.logger.warn('Trial welcome could not be queued.'));
    return { stage: OnboardingStage.DONE, companyId: result.companyId };
  }

  /**
   * The number just proved by SMS for the trial becomes the account's number, so the person can
   * sign in to the phone app with it. Skipped when the account already has a number or another
   * account uses this one (sharing needs approval); never fails the trial.
   */
  private async addTrialNumber(userId: string, phone: string): Promise<void> {
    try {
      if (await this.system(async () => this.prisma.user.findFirst({ where: { phoneE164: phone }, select: { id: true } }))) return;
      await this.system(async () => this.prisma.user.updateMany({ where: { id: userId, phoneE164: null }, data: { phoneE164: phone, phoneVerifiedAt: new Date() } }));
    } catch (error) {
      if (error instanceof Prisma.PrismaClientKnownRequestError && error.code === 'P2002') return;
      this.logger.warn('The trial number could not be added to the account.');
    }
  }

  /**
   * The user's workspace, created on first need: "<first name>'s Workspace", renamable in
   * Settings. A placeholder left by the old paid flow (suspended, never activated) is reused.
   */
  private async ensureWorkspace(tx: Tx, user: Awaited<ReturnType<WelcomeService['loadUser']>>, subscription: Record<string, unknown>) {
    const existing = user.workspace?.company;
    if (existing) {
      // Only the person's own placeholder workspace is reused: one they OWN, that never had a
      // plan. A company they merely joined is never touched by their sign-up.
      if (user.workspace?.role.name !== RoleName.OWNER) throw new ConflictException('You already work in a workspace. Ask its owner about plans.');
      if (existing.paidActivatedAt || existing.trialStartsAt) throw new ConflictException('This workspace already has a plan.');
      return tx.company.update({ where: { id: existing.id }, data: subscription as Prisma.CompanyUpdateInput });
    }
    const name = `${user.name.split(/\s+/)[0] || 'My'}'s Workspace`.slice(0, 100);
    const company = await tx.company.create({ data: { companyCode: await uniqueCompanyCode(tx, user.name.split(/\s+/)[0] ?? ''), companyName: name, isActive: true, ...(subscription as object) } as Prisma.CompanyUncheckedCreateInput });
    // Shop numbers are unique across all companies: the company code (itself unique) keeps it readable ("HQ-ASHA01"),
    // with a short suffix in the rare case someone already typed that number for a shop of their own.
    const readable = `HQ-${company.companyCode}`;
    const taken = await tx.shop.findUnique({ where: { shopNumber: readable }, select: { id: true } });
    const shopNumber = taken ? `${readable}-${randomBytes(2).toString('hex').toUpperCase()}` : readable;
    const shop = await tx.shop.create({ data: { companyId: company.id, shopNumber, shopName: 'Head Office', address: '', contactPerson: user.name, mobile: '', email: user.email } });
    await createDefaultLocation(tx, shop.id, user.id);
    // The creator owns it, and it is the workspace their sessions open.
    await tx.companyMembership.create({ data: { userId: user.id, companyId: company.id, roleId: user.roleId, defaultShopId: shop.id, lastUsedAt: new Date() } });
    return company;
  }

  private async recordConsent(tx: Tx, userId: string, marketingOptIn: boolean, ctx: LoginContext) {
    const acceptedAt = new Date();
    const consent = await tx.userConsent.create({ data: {
      userId, acceptedAt, marketingOptIn,
      termsVersion: this.config.get<string>('TERMS_VERSION', '1.0'), privacyPolicyVersion: this.config.get<string>('PRIVACY_POLICY_VERSION', '1.0'),
      ipAddress: ctx.ip?.slice(0, 45) ?? null, userAgent: ctx.userAgent?.slice(0, 512) ?? null,
    } });
    // The box that says "tips and offers" is the person's ask for the Control Center's news and offers too.
    // A ticked box turns it on; an unticked one never turns off a choice made elsewhere.
    if (marketingOptIn) await tx.user.update({ where: { id: userId }, data: { marketingOptIn: true, marketingOptInAt: acceptedAt, marketingOptInSource: 'signup' } });
    return consent;
  }

  /**
   * Pro or Plus: the suspended workspace, the consent, and a Razorpay order. An open
   * checkout for the same plan is resumed (same order); one for a different plan that was
   * never paid is cancelled first.
   */
  async checkout(actor: RequestUser, dto: WelcomeCheckoutDto, ctx: LoginContext) {
    const intentId = await this.system(async () => this.prisma.$transaction(async tx => {
      await tx.$queryRaw`SELECT id FROM users WHERE id = ${actor.id}::uuid FOR UPDATE`;
      const user = await this.loadUser(actor.id, tx);
      this.assertCreator(user);
      this.assertStage(user, OnboardingStage.PROFILE, OnboardingStage.PLAN);
      const plan = toSubscriptionPlan(dto.plan), billingCycle = toBillingCycle(dto.billing);
      const quote = await this.quotes.quote({ companyId: user.workspace?.company.id ?? null, plan: dto.plan, billing: dto.billing, couponCode: dto.couponCode });
      const details = normalizeBillingDetails(dto.billingDetails);
      const open = await this.openCheckout(user.id, tx);
      // Resumed only when nothing that sets the price has changed (plan, coupon, rules, amount).
      if (open && open.plan === plan && open.billingCycle === billingCycle && (open.couponId ?? null) === (quote.coupon?.couponId ?? null)
        && open.pricingVersion === quote.pricingVersion && open.amountPaise === quote.totalPaise) {
        // Same order, but the buyer may have corrected their invoice details before paying again.
        if (details) await this.billing.setBillingDetails(open.id, details, tx);
        return open.id;
      }
      if (open) await tx.signupIntent.updateMany({ where: { id: open.id, status: { in: [...OPEN_CHECKOUT] } }, data: { status: 'CANCELLED' } });
      const company = user.workspace?.company ?? await this.ensureWorkspace(tx, user, {
        // Suspended until payment is verified server-side (the trial-eligibility backfill
        // treats this exact shape as "never had a trial").
        subscriptionPlan: SubscriptionPlan.TRIAL, subscriptionStatus: SubscriptionStatus.SUSPENDED, trialEndsAt: new Date(0),
      });
      await this.recordConsent(tx, user.id, dto.marketingOptIn === true, ctx);
      const now = Date.now();
      const intent = await tx.signupIntent.create({ data: {
        purpose: SignupPurpose.SIGNUP, status: 'CHECKOUT_PENDING', userId: user.id, companyId: company.id,
        plan, billingCycle, amountPaise: quote.totalPaise, pricingVersion: quote.pricingVersion,
        netPaise: quote.netPaise, taxPaise: quote.taxPaise, gstPercent: quote.gstPercent, discountPaise: quote.discountPaise, bonusMonths: quote.bonusMonths,
        billingDetails: details ? (details as Prisma.InputJsonValue) : undefined,
        couponId: quote.coupon?.couponId ?? null,
        // Session columns are unique and required; a checkout is driven by the signed-in user, not a cookie.
        sessionHash: hashOAuthValue(token()), stateHash: hashOAuthValue(token()), nonceHash: hashOAuthValue(token()),
        oauthExpiresAt: new Date(now), expiresAt: new Date(now + CHECKOUT_WINDOW_MS),
      } });
      return intent.id;
    }));
    return this.system(() => this.billing.checkout(intentId));
  }

  /** What the checkout would charge, worked out the same way as checkout() does it, without opening one. */
  async quote(actor: RequestUser, dto: WelcomeQuoteDto) {
    return this.system(async () => {
      const user = await this.loadUser(actor.id);
      this.assertCreator(user);
      const { coupon, ...rest } = await this.quotes.quote({ companyId: user.workspace?.company.id ?? null, plan: dto.plan, billing: dto.billing, couponCode: dto.couponCode });
      return { ...rest, couponCode: coupon?.code ?? null };
    });
  }

  /** Checks a coupon code on the plan step and returns the discounted price. */
  async couponQuote(actor: RequestUser, dto: { code: string; plan: 'pro' | 'plus'; billing: 'monthly' | 'yearly' }) {
    const user = await this.system(() => this.loadUser(actor.id));
    return this.coupons.quote({ code: dto.code, plan: dto.plan, billing: dto.billing, companyId: user.workspace?.company.id ?? null });
  }

  /** The browser's Razorpay success callback; the webhook may already have done the work. */
  async verifyPayment(actor: RequestUser, orderId: string, paymentId: string, signature: string) {
    return this.system(async () => {
      const intent = await this.prisma.signupIntent.findFirst({ where: { orderId, userId: actor.id } });
      if (!intent) throw new BadRequestException('Payment verification failed.');
      await this.billing.verify(intent.id, orderId, paymentId, signature);
      const user = await this.prisma.user.findUniqueOrThrow({ where: { id: actor.id }, select: { onboardingStage: true } });
      return { ok: true, stage: user.onboardingStage };
    });
  }

  /** "Choose a different plan": drops an unpaid checkout. A paid one is never touched. */
  async cancelCheckout(actor: RequestUser) {
    return this.system(async () => {
      await this.prisma.signupIntent.updateMany({
        where: { userId: actor.id, purpose: SignupPurpose.SIGNUP, amountPaise: { gt: 0 }, status: { in: [...OPEN_CHECKOUT] } },
        data: { status: 'CANCELLED' },
      });
      return { ok: true };
    });
  }
}
