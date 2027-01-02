import { BadRequestException, ConflictException, ForbiddenException, Injectable, Logger, NotFoundException, UnauthorizedException } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { RoleName, type RestoreKey, type Session } from '@prisma/client';
import { verifyAuthenticationResponse, verifyRegistrationResponse } from '@simplewebauthn/server';
import { appOrigins } from '../../common/auth/app-certificates';
import { MOBILE_APP_CLIENT } from '../../common/auth/app-session';
import { hasRealEmail } from '../../common/auth/no-email';
import { storedSignInMethod } from '../../common/auth/onboarding-stage';
import { askRestoreQuestion, restoreQuestionTime } from '../../common/auth/restore-question';
import { idleTimeoutHoursFor, inactiveMs } from '../../common/auth/session-policy';
import { TenantContext } from '../../common/tenant/tenant-context';
import type { RequestUser } from '../../common/types/request-user';
import { PrismaService } from '../../prisma/prisma.service';
import { AuthService, type LoginContext } from './auth.service';
import { PhoneSignInService } from './phone-sign-in.service';
import { carriedKeyAnswer, newKeyAnswer, questionIn } from './restore-answer';

/** The name of the service in every key. The phone app has the same one; a change ends all keys. */
export const RESTORE_SERVICE = { id: 'softdigitconsulting.com', name: 'SoftdigitIMS' };
/** ECDSA with P-256 and SHA-256, the only kind of key that Android makes here. */
const ES256 = -7;
/**
 * How many keys of one sign-in work. After a new one was made, the copy in the cloud stays the one before until Google Play
 * services has replaced it.
 */
export const KEYS_KEPT = 2;

/** Why a key did not open anything, for the log. */
type Refusal = 'answer' | 'unknown' | 'person' | 'origin' | 'service' | 'signature' | 'ended' | 'idle' | 'login';
type KeyWithSignIn = RestoreKey & { session: Session & { user: { id: string; email: string } } };

const system = <T>(work: () => Promise<T>) => TenantContext.runWithSystemAccess(work);
/** Whose key it is, as Android keeps it: the person's id, never the email or the name. */
const handleOf = (userId: string) => Buffer.from(userId, 'utf8').toString('base64url');
const standsNow = (session: Session) => !session.revokedAt && session.expiresAt !== null && session.expiresAt.getTime() > Date.now();

const notKept = () => new ForbiddenException({ statusCode: 403, code: 'RESTORE_KEY_NOT_KEPT', message: 'This sign-in does not come back by itself on a new phone.' });
const keyRefused = () => new BadRequestException({ statusCode: 400, code: 'RESTORE_KEY_REFUSED', message: 'That key cannot be used.' });
const askAgain = () => new ConflictException({ statusCode: 409, code: 'RESTORE_ASK_AGAIN', message: 'This took too long. Try again.' });

/** What the check found wrong. Its own message is not for the log: it repeats what was signed. */
function problemIn(error: unknown): Refusal {
  const code = (error as { code?: unknown } | null)?.code;
  if (code === 'UNEXPECTED_ORIGIN') return 'origin';
  return code === 'UNEXPECTED_RP_ID' ? 'service' : 'signature';
}

/**
 * The sign-in that comes back by itself on a new Android phone ("Restore Credentials"). The old phone makes a key without a
 * word, Google Play services carries it to the new one, and the new phone signs a question of ours with it.
 *
 * The new phone gets the person and the company back, not what somebody proved on the old one: it takes over how and when
 * they signed in, and nothing else (AuthService.issueSessionForUser, `restoredFrom`). What needs a proof asks for one there.
 *
 * A key belongs to one sign-in and works only while that one stands. Signing out, a new password or a login that is shut out
 * end the sign-in, and with it its keys, also the copy in the cloud.
 */
@Injectable()
export class RestoreKeyService {
  private readonly logger = new Logger(RestoreKeyService.name);
  private readonly refused = new Map<Refusal, number>();

  constructor(
    private readonly prisma: PrismaService,
    private readonly config: ConfigService,
    private readonly auth: AuthService,
    private readonly phoneSignIn: PhoneSignInService,
  ) {}

  /** Signed in: what the phone hands to Android to make a key. */
  async options(user: RequestUser, ctx: LoginContext) {
    this.origins();
    const session = await this.signInOf(user, ctx);
    return {
      challenge: askRestoreQuestion(this.config, 'make', session.id),
      rp: RESTORE_SERVICE,
      user: { id: handleOf(user.id), name: RESTORE_SERVICE.name, displayName: RESTORE_SERVICE.name },
      pubKeyCredParams: [{ type: 'public-key', alg: ES256 }],
      attestation: 'none',
      authenticatorSelection: { requireResidentKey: true, residentKey: 'required', userVerification: 'discouraged' },
    };
  }

  /** Signed in: keeps the key that was just made. The same answer again, because ours was lost, is the same key. */
  async keep(user: RequestUser, credential: unknown, ctx: LoginContext) {
    const expectedOrigin = this.origins();
    const session = await this.signInOf(user, ctx);
    const response = newKeyAnswer(credential);
    if (!response) throw keyRefused();
    const question = questionIn(response);
    if (!restoreQuestionTime(this.config, 'make', question, session.id)) throw askAgain();
    const made = await verifyRegistrationResponse({
      response, expectedChallenge: question, expectedOrigin, expectedRPID: RESTORE_SERVICE.id, requireUserVerification: false, supportedAlgorithmIDs: [ES256],
    }).catch((error: unknown) => {
      this.logger.warn(JSON.stringify({ event: 'RESTORE_KEY_REFUSED', reason: problemIn(error), userId: user.id }));
      return null;
    });
    if (!made?.verified) throw keyRefused();
    const { id, publicKey } = made.registrationInfo.credential;
    await this.save(session.id, id, Buffer.from(publicKey).toString('base64url'));
    return { kept: true as const };
  }

  private async save(sessionId: string, credentialId: string, publicKey: string): Promise<void> {
    await system(() => this.prisma.$transaction(async (tx) => {
      await tx.restoreKey.createMany({ data: [{ sessionId, credentialId, publicKey }], skipDuplicates: true });
      const key = await tx.restoreKey.findUniqueOrThrow({ where: { credentialId }, select: { sessionId: true } });
      if (key.sessionId !== sessionId) throw keyRefused();
      const older = await tx.restoreKey.findMany({ where: { sessionId }, orderBy: [{ createdAt: 'desc' }, { id: 'desc' }], skip: KEYS_KEPT, select: { id: true } });
      if (older.length) await tx.restoreKey.deleteMany({ where: { id: { in: older.map((one) => one.id) } } });
    }));
  }

  /** Nobody signed in: the question for a key that was carried over. */
  start(ctx: LoginContext) {
    this.origins();
    this.assertPhoneApp(ctx);
    return { challenge: askRestoreQuestion(this.config, 'use'), rpId: RESTORE_SERVICE.id, allowCredentials: [], userVerification: 'discouraged' };
  }

  /** Nobody signed in: opens the sign-in of a key again on this phone. The old phone stays signed in: it still has to send what waits on it. */
  async restore(credential: unknown, ctx: LoginContext, deviceToken: string | null) {
    const expectedOrigin = this.origins();
    this.assertPhoneApp(ctx);
    return system(async () => {
      const response = carriedKeyAnswer(credential);
      if (!response) throw this.refuse('answer');
      const question = questionIn(response);
      const askedAt = restoreQuestionTime(this.config, 'use', question);
      if (!askedAt) throw askAgain();

      const key = await this.prisma.restoreKey.findUnique({ where: { credentialId: response.id }, include: { session: { include: { user: { select: { id: true, email: true } } } } } });
      if (!key) throw this.refuse('unknown');
      const { session } = key;
      if (response.response.userHandle !== handleOf(session.userId)) throw this.refuse('person', session.userId);
      let problem: Refusal | null;
      try {
        const { verified } = await verifyAuthenticationResponse({
          response, expectedChallenge: question, expectedOrigin, expectedRPID: RESTORE_SERVICE.id, requireUserVerification: false,
          credential: { id: key.credentialId, publicKey: Uint8Array.from(Buffer.from(key.publicKey, 'base64url')), counter: 0 },
        });
        problem = verified ? null : 'signature';
      } catch (error) {
        problem = problemIn(error);
      }
      problem ??= await this.problemOf(key, ctx);
      if (problem) throw this.refuse(problem, session.userId);

      // Never before the question: two servers' clocks may differ, and the same question must not fit twice.
      const usedAt = new Date(Math.max(Date.now(), askedAt.getTime()));
      const claimed = await this.prisma.restoreKey.updateMany({ where: { id: key.id, OR: [{ lastUsedAt: null }, { lastUsedAt: { lt: askedAt } }] }, data: { lastUsedAt: usedAt } });
      if (!claimed.count) throw askAgain();

      // The phone asks once more when our answer was lost. That is the same move, and was told already.
      const toldAlready = await this.prisma.session.findFirst({ where: { userId: session.userId, deviceId: ctx.deviceId, restoredFromId: session.id }, select: { id: true } });
      const method = storedSignInMethod(session.authMethod);
      const result = await this.auth.issueSessionForUser(
        session.userId, { ...ctx, method, restoredFrom: { id: session.id, createdAt: session.createdAt } }, session.activeCompanyId ?? undefined,
      );
      // Not waited for: the phone gives up after a few seconds, and a slow mail is no reason to.
      if (!toldAlready) {
        void this.phoneSignIn.noticeIfNewPhone(session.userId, ctx, deviceToken, 'restore').catch(() => this.logger.warn('The notice about a sign-in that was carried over could not be sent.'));
      }
      return { accessToken: result.accessToken, refreshToken: result.refreshCookieValue, user: result.user };
    });
  }

  /** Why the sign-in of a key that is right does not come back; null when it does. */
  private async problemOf({ session }: KeyWithSignIn, ctx: LoginContext): Promise<Refusal | null> {
    if (session.client !== MOBILE_APP_CLIENT || !standsNow(session)) return 'ended';
    const { userId, activeCompanyId: companyId } = session;
    const membership = companyId ? await this.prisma.companyMembership.findUnique({ where: { userId_companyId: { userId, companyId } }, select: { role: { select: { name: true } } } }) : null;
    if (!comesBack(session, membership?.role.name)) return 'login';
    // As for a renewal (AuthService): a phone that cannot lock itself opens nothing that rested for long. The old phone stays signed in.
    const idleHours = idleTimeoutHoursFor(await this.auth.sessionPolicy(companyId), { phoneApp: true, appLockOff: ctx.appLockOff === true });
    return idleHours > 0 && inactiveMs(session.lastSeenAt, undefined) > idleHours * 3600_000 ? 'idle' : null;
  }

  /** The names of the apps that may use this; 404 while there are none. */
  private origins(): string[] {
    const origins = appOrigins();
    if (!origins.length) throw new NotFoundException();
    return origins;
  }

  private assertPhoneApp(ctx: LoginContext): void {
    if (ctx.client !== MOBILE_APP_CLIENT || !ctx.deviceId) throw new BadRequestException('This works in the SoftdigitIMS phone app.');
  }

  /** The sign-in of the request, on its own phone, when it may have a key. */
  private async signInOf(user: RequestUser, ctx: LoginContext): Promise<Session> {
    this.assertPhoneApp(ctx);
    if (user.supportSessionId || !user.sessionId) throw notKept();
    const session = await system(() => this.prisma.session.findFirst({ where: { id: user.sessionId, userId: user.id }, include: { user: { select: { id: true, email: true } } } }));
    // The phone renews after a 401 and hears there why its sign-in has ended.
    if (!session || !standsNow(session)) throw new UnauthorizedException();
    if (session.client !== MOBILE_APP_CLIENT || session.deviceId !== ctx.deviceId || !comesBack(session, user.role)) throw notKept();
    return session;
  }

  /** Counted, so that a wrong certificate in the settings is seen: the phone says nothing. */
  private refuse(reason: Refusal, userId?: string): UnauthorizedException {
    const count = (this.refused.get(reason) ?? 0) + 1;
    this.refused.set(reason, count);
    this.logger.warn(JSON.stringify({ event: 'RESTORE_REFUSED', reason, sinceStart: count, ...(userId ? { userId } : {}) }));
    return new UnauthorizedException({ statusCode: 401, code: 'RESTORE_REFUSED', message: 'Sign in again on this phone.' });
  }
}

/**
 * Which sign-ins come back at all. Not one that HR's code opened, and not one of a staff login, which has no pages in this
 * app. Without an email there is nobody to tell, and no code to ask for when something needs a proof.
 */
function comesBack(session: Pick<Session, 'authMethod'> & { user: { email: string } }, role: RoleName | undefined): boolean {
  return session.authMethod !== 'hr_code' && role !== RoleName.STAFF && hasRealEmail(session.user.email);
}
