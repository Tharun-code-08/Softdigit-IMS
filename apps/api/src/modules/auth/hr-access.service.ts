import { BadRequestException, Injectable } from '@nestjs/common';
import { AuditAction, AuthChallengePurpose, type Prisma } from '@prisma/client';
import { HR_CODE_MINUTES, HR_LOCK_MINUTES, HrDoor, hrDoorRefusal } from '../../common/auth/hr-door.service';
import { HrOffice } from '../../common/auth/hr-office.service';
import { refusal, type SignInRefusal } from '../../common/auth/sign-in-refusals';
import type { OtpChannel } from '../../common/otp/otp.service';
import { TenantContext } from '../../common/tenant/tenant-context';
import type { RequestUser } from '../../common/types/request-user';
import { PrismaService } from '../../prisma/prisma.service';
import { AuditService } from '../audit/audit.service';
import { AuthService } from './auth.service';
import type { MfaCodeMethod } from './dto/mfa-login-verify.dto';
import { MfaService } from './mfa.service';

export const HR_MAX_WRONG_CODES = 5;
/** Wrong codes add up over this time, in all browsers of the person. */
const TRIES_MS = 30 * 60_000;

const reasonOf = (error: BadRequestException) => (error.getResponse() as { code?: SignInRefusal }).code ?? 'CODE_WRONG';

/**
 * Opens the HR pages with a code (common/auth/hr-door.service.ts). Tries are counted per person and apart from the ones
 * at sign-in, and a right code clears them: HR types many right codes a day. Too many wrong ones lock the login like
 * there, and close HR.
 */
@Injectable()
export class HrAccessService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly door: HrDoor,
    private readonly office: HrOffice,
    private readonly mfa: MfaService,
    private readonly auth: AuthService,
    private readonly audit: AuditService,
  ) {}

  async status(user: RequestUser, idleMs?: number) {
    const [applies, rules, ownEmployeeId] = await Promise.all([this.door.appliesTo(user), this.office.rulesFor(user), this.ownRecordOf(user)]);
    const can = { changePeople: rules.mayChangePeople, showCode: rules.mayLetIn, approvePhone: rules.mayLetIn, giveHr: rules.isOwner };
    const always = { lockMinutes: HR_LOCK_MINUTES, codeMinutes: HR_CODE_MINUTES, can, ownEmployeeId };
    if (!applies) return { applies, state: 'OPEN' as const, openUntil: null, codeUntil: null, ...always, twoStep: null };
    return { applies, ...(await this.door.look(user, idleMs)), ...always, twoStep: await this.mfa.getStatus(user.id) };
  }

  /** The record the Owner named in the invitation, else the one of this login. So a list can leave out what the server would refuse. */
  private async ownRecordOf({ id: userId, companyId, ownEmployeeId }: RequestUser): Promise<string | null> {
    if (ownEmployeeId || !companyId) return ownEmployeeId ?? null;
    return (await this.prisma.employee.findFirst({ where: { companyId, userId }, select: { id: true } }))?.id ?? null;
  }

  async sendCode(user: RequestUser, channel?: OtpChannel) {
    await this.assertMayType(user);
    return this.mfa.sendSettingsCode(user.id, channel, 'HR_ACCESS');
  }

  async confirm(user: RequestUser, code: string, chosen?: MfaCodeMethod) {
    await this.assertMayType(user);
    const twoStep = await this.mfa.getStatus(user.id);
    const method = chosen ?? twoStep.method ?? 'totp';
    if (!(method === 'totp' ? twoStep.app : twoStep.mobile)) {
      throw new BadRequestException(method === 'totp' ? 'No authenticator app is set up for this account.' : 'Codes to a mobile are not on for this account.');
    }
    // Counted before the code is checked, so that guesses sent at the same moment do not get around the limit.
    const tries = await this.countTry(user.id);
    try {
      await this.mfa.useFreshCode(user.id, code, method);
    } catch (error) {
      // Only a wrong code is a try: not one that has ended or was just used (sent twice), nor a fault of the server.
      if (!(error instanceof BadRequestException) || reasonOf(error) === 'CODE_ENDED') {
        await this.takeTryBack(user.id);
        throw error;
      }
      await this.fail(user, error, HR_MAX_WRONG_CODES - tries);
    }
    const view = await this.door.open(user);
    await this.forgetTries(user.id);
    // A lock from wrong codes here is over, as after a sign-in: later one mistyped password must not lock again at once.
    await TenantContext.runWithSystemAccess(() => this.prisma.user.updateMany({ where: { id: user.id, failedLoginCount: { gt: 0 } }, data: { failedLoginCount: 0 } }));
    await this.record(user, 'OPENED');
    return view;
  }

  async lock(user: RequestUser) {
    await this.door.close(user);
    return { ok: true as const };
  }

  /** A code opens nothing for a sign-in that is refused for another reason, nor for a login that is locked. */
  private async assertMayType(user: RequestUser): Promise<void> {
    const { state } = await this.door.look(user);
    if (state !== 'OPEN' && state !== 'LOCKED') throw hrDoorRefusal(state);
    await TenantContext.runWithSystemAccess(() => this.assertNotLocked(this.prisma, user.id));
  }

  private async assertNotLocked(db: Pick<Prisma.TransactionClient, 'user'>, userId: string): Promise<void> {
    const { lockedUntil } = await db.user.findUniqueOrThrow({ where: { id: userId }, select: { lockedUntil: true } });
    if (lockedUntil && lockedUntil.getTime() > Date.now()) throw this.loginLocked(lockedUntil);
  }

  private loginLocked(until: Date | null) {
    const wait = until ? { retryAfterSeconds: Math.max(1, Math.ceil((until.getTime() - Date.now()) / 1000)) } : undefined;
    return new BadRequestException(refusal(400, 'LOGIN_LOCKED', 'Too many wrong codes. Your login is locked for a while. Try again later.', wait));
  }

  private async fail(user: RequestUser, error: BadRequestException, left: number): Promise<never> {
    await this.record(user, 'WRONG_CODE');
    if (left <= 0) {
      const until = await TenantContext.runWithSystemAccess(() => this.auth.lockAccountForMfa(user.id));
      await this.door.close(user);
      await this.forgetTries(user.id);
      throw this.loginLocked(until);
    }
    throw new BadRequestException(refusal(400, reasonOf(error), `${error.message} ${left} ${left === 1 ? 'try' : 'tries'} left before your login is locked for a while.`));
  }

  /** One at a time per person: two requests with the last try take turns. */
  private inTurn<T>(userId: string, work: (tx: Prisma.TransactionClient) => Promise<T>): Promise<T> {
    return TenantContext.runWithSystemAccess(() =>
      this.prisma.$transaction(async (tx) => {
        await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtext(${`hr-access:${userId}`}::text))`;
        return work(tx);
      }),
    );
  }

  private triesOf(userId: string) {
    return { userId, purpose: AuthChallengePurpose.HR_ACCESS, tokenHash: `hr-access-tries:${userId}`, consumedAt: null };
  }

  /** How many tries were made, this one included. */
  private countTry(userId: string): Promise<number> {
    return this.inTurn(userId, async (tx) => {
      // Again, in turn: another request may have used the last try since the first look.
      await this.assertNotLocked(tx, userId);
      const open = await tx.authChallenge.findFirst({ where: { ...this.triesOf(userId), expiresAt: { gt: new Date() } }, select: { id: true, attemptCount: true } });
      if (!open) {
        await tx.authChallenge.create({ data: { ...this.triesOf(userId), attemptCount: 1, expiresAt: new Date(Date.now() + TRIES_MS) } });
        return 1;
      }
      if (open.attemptCount >= HR_MAX_WRONG_CODES) throw this.loginLocked(null);
      const { attemptCount } = await tx.authChallenge.update({ where: { id: open.id }, data: { attemptCount: { increment: 1 } }, select: { attemptCount: true } });
      return attemptCount;
    });
  }

  private async takeTryBack(userId: string): Promise<void> {
    await TenantContext.runWithSystemAccess(() => this.prisma.authChallenge.updateMany({ where: { ...this.triesOf(userId), attemptCount: { gt: 0 } }, data: { attemptCount: { decrement: 1 } } }));
  }

  private async forgetTries(userId: string): Promise<void> {
    await TenantContext.runWithSystemAccess(() => this.prisma.authChallenge.updateMany({ where: this.triesOf(userId), data: { consumedAt: new Date() } }));
  }

  private record(user: RequestUser, event: 'OPENED' | 'WRONG_CODE') {
    return this.audit.logTenant(user, { action: AuditAction.UPDATE, entityType: 'HR_ACCESS', entityId: user.id, newValues: { event } });
  }
}
