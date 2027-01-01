import { BadRequestException, ConflictException, ForbiddenException, Injectable, Logger, ServiceUnavailableException } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { AuthChallengePurpose } from '@prisma/client';
import { createHash, createPublicKey, randomBytes, randomInt, verify as verifySignature } from 'crypto';
import { MailService } from '../../common/mail/mail.service';
import { stepUpCodeHtml, stepUpCodeSubject, stepUpCodeText } from '../../common/mail/phone-sign-in.template';
import { OtpService } from '../../common/otp/otp.service';
import { HR_APP_CLIENT, MOBILE_APP_CLIENT } from '../../common/auth/app-session';
import { isPhoneAppSignIn } from '../../common/auth/phone-app-sign-in';
import { signStepUpPass, stepUpPassValid } from '../../common/auth/step-up';
import { TenantContext } from '../../common/tenant/tenant-context';
import { PrismaService } from '../../prisma/prisma.service';
import { MfaService } from './mfa.service';
import { maskEmail } from './phone-sign-in.service';

const sha256 = (value: string) => createHash('sha256').update(value).digest('hex');
/** A key registers without a code only this soon after a full sign-in on that phone. */
export const FRESH_SIGN_IN_MS = 10 * 60_000;
export const CHALLENGE_TTL_MS = 60_000;
export const EMAIL_CODE_TTL_MS = 10 * 60_000;
export const EMAIL_CODE_MAX_ATTEMPTS = 5;
/** So many wrong codes of one person within this time, on all their phones and of every kind; then no code is taken until it is over. */
export const MAX_WRONG_CODES = 5;
export const WRONG_CODES_MS = 30 * 60_000;
/** Ed25519 public keys in SPKI DER: this prefix + the 32 raw bytes. */
const ED25519_SPKI_PREFIX = Buffer.from('302a300506032b6570032100', 'hex');

const EMAIL_CODE_ENDED = 'This code has expired. Ask for a new one.';

/** An authenticator app is set up. Two-step on mobile codes alone has none: it confirms by email. */
const hasAuthenticator = (account: { mfaEnabled: boolean; mfaSecretEncrypted: string | null }) => account.mfaEnabled && Boolean(account.mfaSecretEncrypted);

/** What the phone signs: fixed words, the challenge, the person and the phone. */
export function stepUpMessage(nonce: string, userId: string, deviceId: string): Buffer {
  return Buffer.from(`softdigit-step-up\n${nonce}\n${userId}\n${deviceId}`, 'utf8');
}

function publicKeyFrom(raw: string) {
  const bytes = Buffer.from(raw, 'base64url');
  if (bytes.length !== 32) throw new BadRequestException('That key is not valid.');
  return createPublicKey({ key: Buffer.concat([ED25519_SPKI_PREFIX, bytes]), format: 'der', type: 'spki' });
}

type StepUpUser = { id: string; appDeviceId?: string; sessionId?: string };
type Ctx = { ip?: string | null; userAgent?: string | null; deviceName?: string | null; headers?: Record<string, unknown> };

/**
 * Step-up before sensitive actions in the phone app (mobile roadmap A10). The phone registers the
 * public half of a signing key; a sensitive action then needs a 5-minute pass, obtained by signing
 * a 60-second challenge after fingerprint / face / PIN, or with an authenticator or emailed code.
 */
@Injectable()
export class StepUpService {
  private readonly logger = new Logger(StepUpService.name);

  constructor(
    private readonly prisma: PrismaService,
    private readonly config: ConfigService,
    private readonly mfa: MfaService,
    private readonly mail: MailService,
    private readonly otp: OtpService,
  ) {}

  private device(user: StepUpUser): string {
    if (!user.appDeviceId) throw new BadRequestException('Confirming sensitive actions works in the SoftdigitIMS phone app.');
    return user.appDeviceId;
  }

  private system<T>(fn: () => Promise<T>) {
    return TenantContext.runWithSystemAccess(fn);
  }

  private async account(userId: string) {
    return this.system(() => this.prisma.user.findUniqueOrThrow({ where: { id: userId }, select: { id: true, name: true, email: true, mfaEnabled: true, mfaSecretEncrypted: true } }));
  }

  /** In the phone app an account with an authenticator confirms with it, not with a mailed code. */
  private async mailedCodeAllowed(user: StepUpUser, account: { mfaEnabled: boolean; mfaSecretEncrypted: string | null }) {
    return !(hasAuthenticator(account) && (await isPhoneAppSignIn(this.prisma, user)));
  }

  private async assertMailedCodeAllowed(user: StepUpUser, account: { mfaEnabled: boolean; mfaSecretEncrypted: string | null }) {
    if (!(await this.mailedCodeAllowed(user, account))) {
      throw new BadRequestException({ statusCode: 400, code: 'STEP_UP_USE_AUTHENTICATOR', message: 'Use the code from your authenticator app.' });
    }
  }

  /** What this phone can use to confirm. */
  async options(user: StepUpUser) {
    const deviceId = this.device(user);
    const [key, account] = await Promise.all([
      this.system(() => this.prisma.stepUpDevice.findUnique({ where: { userId_deviceId: { userId: user.id, deviceId } }, select: { id: true } })),
      this.account(user.id),
    ]);
    return { deviceKey: Boolean(key), authenticator: hasAuthenticator(account), emailMasked: maskEmail(account.email), emailCode: await this.mailedCodeAllowed(user, account) };
  }

  /**
   * Registers (or replaces) this phone's key: right after a full sign-in on it, or with a pass from
   * a code. A stolen sign-in alone cannot add a key later.
   */
  async registerKey(user: StepUpUser, publicKey: string, ctx: Ctx) {
    const deviceId = this.device(user);
    publicKeyFrom(publicKey);
    const withPass = stepUpPassValid(this.config, ctx.headers?.['x-step-up'], user.id, deviceId);
    if (!withPass) {
      const session = await this.system(() => this.prisma.session.findFirst({
        where: { userId: user.id, deviceId, client: { in: [MOBILE_APP_CLIENT, HR_APP_CLIENT] }, revokedAt: null },
        orderBy: { createdAt: 'desc' }, select: { createdAt: true },
      }));
      if (!session || Date.now() - session.createdAt.getTime() > FRESH_SIGN_IN_MS) {
        throw new ForbiddenException({ statusCode: 403, code: 'STEP_UP_KEY_NEEDS_CODE', message: 'Confirm with a code first, then this phone can use your fingerprint.' });
      }
    }
    await this.system(() => this.prisma.stepUpDevice.upsert({
      where: { userId_deviceId: { userId: user.id, deviceId } },
      create: { userId: user.id, deviceId, publicKey },
      update: { publicKey, lastUsedAt: null, createdAt: new Date() },
    }));
    this.logger.log(JSON.stringify({ event: 'STEP_UP_KEY_REGISTERED', userId: user.id, viaCode: withPass }));
    return { registered: true };
  }

  /** A one-time challenge for this phone to sign (60 seconds). */
  async challenge(user: StepUpUser, ctx: Ctx) {
    const deviceId = this.device(user);
    const key = await this.system(() => this.prisma.stepUpDevice.findUnique({ where: { userId_deviceId: { userId: user.id, deviceId } } }));
    if (!key) throw new ConflictException({ statusCode: 409, code: 'STEP_UP_NO_KEY', message: 'This phone has no key yet. Confirm with a code.' });
    const nonce = randomBytes(32).toString('base64url');
    const expiresAt = new Date(Date.now() + CHALLENGE_TTL_MS);
    await this.system(() => this.prisma.authChallenge.create({ data: {
      userId: user.id, purpose: AuthChallengePurpose.STEP_UP, tokenHash: sha256(nonce), deviceId, expiresAt,
      requestedIp: ctx.ip ?? null, requestedUserAgent: ctx.userAgent?.slice(0, 512) ?? null,
    } }));
    return { nonce, expiresAt: expiresAt.toISOString() };
  }

  /** The signed challenge: once, before it expires, from this phone, with its key. */
  async verify(user: StepUpUser, nonce: string, signature: string) {
    const deviceId = this.device(user);
    const refused = () => new BadRequestException('That did not confirm. Try again, or use a code.');
    const now = new Date();
    const challenge = await this.system(() => this.prisma.authChallenge.findFirst({
      where: { userId: user.id, purpose: AuthChallengePurpose.STEP_UP, tokenHash: sha256(nonce), deviceId, consumedAt: null, expiresAt: { gt: now } },
    }));
    if (!challenge) throw refused();
    const claimed = await this.system(() => this.prisma.authChallenge.updateMany({ where: { id: challenge.id, consumedAt: null }, data: { consumedAt: now } }));
    if (!claimed.count) throw refused();
    const key = await this.system(() => this.prisma.stepUpDevice.findUnique({ where: { userId_deviceId: { userId: user.id, deviceId } } }));
    if (!key) throw refused();
    let ok = false;
    try {
      const sig = Buffer.from(signature, 'base64url');
      ok = sig.length === 64 && verifySignature(null, stepUpMessage(nonce, user.id, deviceId), publicKeyFrom(key.publicKey), sig);
    } catch {
      ok = false;
    }
    if (!ok) {
      this.logger.warn(JSON.stringify({ event: 'STEP_UP_SIGNATURE_REJECTED', userId: user.id }));
      throw refused();
    }
    await this.system(() => this.prisma.stepUpDevice.update({ where: { id: key.id }, data: { lastUsedAt: now } }));
    return signStepUpPass(this.config, user.id, deviceId);
  }

  /** Fallback without the key and without an authenticator: a code to the account's email. */
  async startEmailCode(user: StepUpUser, ctx: Ctx) {
    const deviceId = this.device(user);
    const account = await this.account(user.id);
    await this.assertMailedCodeAllowed(user, account);
    const testCode = this.otp.testCode();
    if (!testCode && !this.mail.isConfigured()) throw new ServiceUnavailableException('We could not email a code right now. Try again later.');
    const ticket = randomBytes(32).toString('base64url');
    const code = testCode ?? String(randomInt(0, 1_000_000)).padStart(6, '0');
    const expiresAt = new Date(Date.now() + EMAIL_CODE_TTL_MS);
    await this.system(async () => {
      // Only the newest emailed code works.
      await this.prisma.authChallenge.updateMany({ where: { userId: user.id, purpose: AuthChallengePurpose.STEP_UP_EMAIL, consumedAt: null }, data: { consumedAt: new Date() } });
      await this.prisma.authChallenge.create({ data: {
        userId: user.id, purpose: AuthChallengePurpose.STEP_UP_EMAIL, tokenHash: sha256(ticket), codeHash: sha256(`${ticket}:${code}`), deviceId, expiresAt,
        requestedIp: ctx.ip ?? null, requestedUserAgent: ctx.userAgent?.slice(0, 512) ?? null,
      } });
    });
    if (this.mail.isConfigured()) {
      const content = { userName: account.name, code, deviceName: ctx.deviceName || 'a phone', expiresMinutes: EMAIL_CODE_TTL_MS / 60_000 };
      try {
        await this.mail.sendPlatformMail({ template: 'step_up_code', sensitive: true, to: account.email, subject: stepUpCodeSubject(), text: stepUpCodeText(content), html: stepUpCodeHtml(content) });
      } catch {
        if (!testCode) throw new ServiceUnavailableException('We could not email a code right now. Try again later.');
      }
    }
    return { ticket, emailMasked: maskEmail(account.email), expiresAt: expiresAt.toISOString(), testMode: Boolean(testCode) };
  }

  /** A code instead of the key: the emailed one (with its ticket) or the authenticator's. */
  async verifyCode(user: StepUpUser, code: string, ticket?: string) {
    const deviceId = this.device(user);
    if (!/^\d{6}$/.test(code ?? '')) throw new BadRequestException('Enter the 6-digit code.');
    if (ticket) {
      // Also for a code sent before the authenticator was set up.
      await this.assertMailedCodeAllowed(user, await this.account(user.id));
      const mailed = await this.openEmailCode(user.id, deviceId, ticket);
      await this.tryCode(user.id, deviceId, () => this.useEmailCode(mailed, ticket, code));
    } else {
      const account = await this.account(user.id);
      if (!hasAuthenticator(account)) throw new BadRequestException('Ask for a code by email.');
      await this.tryCode(user.id, deviceId, () => this.mfa.verifyAuthenticatorCode(user.id, code));
    }
    return signStepUpPass(this.config, user.id, deviceId);
  }

  private async openEmailCode(userId: string, deviceId: string, ticket: string) {
    const challenge = await this.system(() => this.prisma.authChallenge.findFirst({ where: { tokenHash: sha256(ticket), purpose: AuthChallengePurpose.STEP_UP_EMAIL, userId } }));
    if (!challenge || challenge.consumedAt || challenge.expiresAt.getTime() <= Date.now() || challenge.deviceId !== deviceId) throw new BadRequestException(EMAIL_CODE_ENDED);
    return challenge;
  }

  /** Whether the emailed code is right; a right one is used up. */
  private async useEmailCode(challenge: { id: string; codeHash: string | null }, ticket: string, code: string): Promise<boolean> {
    // Count the try before checking, so parallel guesses cannot exceed the limit.
    const reserved = await this.system(() => this.prisma.authChallenge.updateMany({ where: { id: challenge.id, consumedAt: null, attemptCount: { lt: EMAIL_CODE_MAX_ATTEMPTS } }, data: { attemptCount: { increment: 1 } } }));
    if (!reserved.count) throw new BadRequestException('Too many attempts. Ask for a new code.');
    if (challenge.codeHash !== sha256(`${ticket}:${code}`)) return false;
    const consumed = await this.system(() => this.prisma.authChallenge.updateMany({ where: { id: challenge.id, consumedAt: null }, data: { consumedAt: new Date() } }));
    if (!consumed.count) throw new BadRequestException(EMAIL_CODE_ENDED);
    return true;
  }

  /**
   * Every check of a typed code goes through here. Wrong ones add up for the person, and a right one clears them. Too many
   * close this way for a while, not the login; the fingerprint does not count and goes on working.
   */
  private async tryCode(userId: string, deviceId: string, isRight: () => Promise<boolean>): Promise<void> {
    // Counted before the code is looked at, so that guesses sent at the same moment do not get around the limit.
    const { tries, until } = await this.countTry(userId);
    if (tries > MAX_WRONG_CODES) throw await this.tooManyCodes(userId, deviceId, until);
    let right: boolean;
    try {
      right = await isRight();
    } catch (error) {
      // Not a wrong code: one that has ended meanwhile, or a fault of the server.
      await this.takeTryBack(userId);
      throw error;
    }
    if (right) return this.forgetTries(userId);
    throw tries === MAX_WRONG_CODES ? await this.tooManyCodes(userId, deviceId, until) : new BadRequestException('That code is not correct.');
  }

  /** The row that counts. Challenges to sign have a hash in its place, so the two never meet. */
  private triesOf(userId: string) {
    return { userId, purpose: AuthChallengePurpose.STEP_UP, tokenHash: `step-up-tries:${userId}`, consumedAt: null };
  }

  /** How many tries were made, this one included: one more than the limit when there was none left. */
  private countTry(userId: string): Promise<{ tries: number; until: Date }> {
    return this.system(() =>
      this.prisma.$transaction(async (tx) => {
        // One at a time for each person: two requests with the last try take turns.
        await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtext(${`step-up-tries:${userId}`}::text))`;
        const open = await tx.authChallenge.findFirst({ where: { ...this.triesOf(userId), expiresAt: { gt: new Date() } }, select: { id: true, attemptCount: true, expiresAt: true } });
        if (!open) {
          const until = new Date(Date.now() + WRONG_CODES_MS);
          await tx.authChallenge.create({ data: { ...this.triesOf(userId), attemptCount: 1, expiresAt: until } });
          return { tries: 1, until };
        }
        if (open.attemptCount < MAX_WRONG_CODES) await tx.authChallenge.update({ where: { id: open.id }, data: { attemptCount: { increment: 1 } } });
        return { tries: open.attemptCount + 1, until: open.expiresAt };
      }),
    );
  }

  private async takeTryBack(userId: string): Promise<void> {
    await this.system(() => this.prisma.authChallenge.updateMany({ where: { ...this.triesOf(userId), attemptCount: { gt: 0 } }, data: { attemptCount: { decrement: 1 } } }));
  }

  private async forgetTries(userId: string): Promise<void> {
    await this.system(() => this.prisma.authChallenge.updateMany({ where: this.triesOf(userId), data: { consumedAt: new Date() } }));
  }

  private async tooManyCodes(userId: string, deviceId: string, until: Date) {
    const retryAfterSeconds = Math.max(1, Math.ceil((until.getTime() - Date.now()) / 1000));
    const minutes = Math.ceil(retryAfterSeconds / 60);
    const key = await this.system(() => this.prisma.stepUpDevice.findUnique({ where: { userId_deviceId: { userId, deviceId } }, select: { id: true } }));
    this.logger.warn(JSON.stringify({ event: 'STEP_UP_TOO_MANY_CODES', userId }));
    return new BadRequestException({
      statusCode: 400,
      code: 'TOO_MANY_CODES',
      message: `Too many wrong codes. Try again in ${minutes} minute${minutes === 1 ? '' : 's'}${key ? ', or use your fingerprint' : ''}.`,
      details: { retryAfterSeconds },
    });
  }
}
