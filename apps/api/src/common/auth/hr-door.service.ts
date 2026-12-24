import { Injectable, UnauthorizedException } from '@nestjs/common';
import { MembershipStatus, RoleName } from '@prisma/client';
import { PrismaService } from '../../prisma/prisma.service';
import { TenantContext } from '../tenant/tenant-context';
import type { RequestUser } from '../types/request-user';
import { HrOffice, hrRefusal } from './hr-office.service';
import { resolveRequestUser } from './membership-resolver';
import { isOwnSignIn, LOGIN_PROOF, loginProblem, type LoginProblem } from './pay-logins';
import { holdsPermission, OWNER_GRANTED_PERMISSIONS } from './permission-catalog';

export const HR_LOCK_MINUTES = 30;
export const HR_CODE_MINUTES = 5;
const LOCK_MS = HR_LOCK_MINUTES * 60_000;
const CODE_MS = HR_CODE_MINUTES * 60_000;
/** A use is written down at most this often. */
const USE_EVERY_MS = 60_000;

export type HrDoorState = 'OPEN' | 'LOCKED' | 'SIGN_IN_AGAIN' | 'EMAIL_REQUIRED' | 'OWN_PASSWORD_REQUIRED' | 'TWO_STEP_REQUIRED' | 'NEW_TWO_STEP_REQUIRED' | 'WEBSITE_ONLY';
const STATE_OF: Record<LoginProblem, HrDoorState> = {
  HR_NEEDS_EMAIL: 'EMAIL_REQUIRED', HR_NEEDS_OWN_PASSWORD: 'OWN_PASSWORD_REQUIRED', HR_NEEDS_TWO_STEP: 'TWO_STEP_REQUIRED', HR_NEEDS_NEW_TWO_STEP: 'NEW_TWO_STEP_REQUIRED',
};
export type HrDoorView = {
  state: HrDoorState;
  /** When the pages lock if nobody uses them from now on. */
  openUntil: Date | null;
  /** Until when steps that need a fresh code go through. */
  codeUntil: Date | null;
};

/** Each text is enough alone: an older desktop app shows only that. */
const REFUSALS = {
  WEBSITE_ONLY: ['HR_WEBSITE_ONLY', 'HR works on the website. Open it in the browser.'],
  TWO_STEP_REQUIRED: ['HR_TWO_STEP_REQUIRED', 'HR needs two-step verification. Sign in on the website with your email and password, turn it on in your account settings, then sign in once more.'],
  EMAIL_REQUIRED: ['HR_NEEDS_EMAIL', 'Your login has no email address yet. HR needs one.'],
  OWN_PASSWORD_REQUIRED: ['HR_NEEDS_OWN_PASSWORD', 'You can see salaries, so first show that this login is yours alone: sign out, choose a new password with "Forgot password", and sign in with it.'],
  NEW_TWO_STEP_REQUIRED: ['HR_NEEDS_NEW_TWO_STEP', 'Set up two-step verification again: sign in on the website with your email and password, turn it off and on in your account settings, then sign in once more.'],
  SIGN_IN_AGAIN: ['HR_SIGN_IN_AGAIN', 'Your two-step verification was changed. Sign in once more to open HR.'],
  LOCKED: ['HR_LOCKED', 'HR is locked. Open HR on the website and type your code.'],
} as const;

export function hrDoorRefusal(state: Exclude<HrDoorState, 'OPEN'>) {
  const [code, message] = REFUSALS[state];
  return hrRefusal(code, message);
}

/** For a step that depends on what is sent, such as changing a bank account. HrDoorGuard has worked out whether a code is needed. */
export function assertHrCode(user: Pick<RequestUser, 'hrCodeNeeded'>): void {
  if (user.hrCodeNeeded) throw hrRefusal('HR_CODE_REQUIRED', 'This step needs your code again. Open HR on the website and type it there.');
}

/**
 * The door of the HR pages, for the Owner, HR and everybody who sees salaries, in a company with an HR role. A sign-in
 * passes when the person has two-step, it is newer than that two-step, and HR was used in the last 30 minutes. The login
 * must also be proven to be the person's own (pay-logins.ts); not the Owner's, which nobody else can change. Everybody
 * else passes freely. The times belong to the sign-in, so opening HR in one browser does not open it in another.
 */
@Injectable()
export class HrDoor {
  constructor(
    private readonly prisma: PrismaService,
    private readonly office: HrOffice,
  ) {}

  async appliesTo(user: RequestUser): Promise<boolean> {
    // Asked in a guard too, where no company is set yet: without system access the switch would read as off.
    const rules = await TenantContext.runWithSystemAccess(() => this.office.rulesFor(user));
    return rules.isOn && (rules.isOwner || !!user.isHr || OWNER_GRANTED_PERMISSIONS.some((permission) => holdsPermission(user.permissions, permission)));
  }

  /** Whether two-step has to stay on: the person passes this door in one of their companies. */
  isNeededBy(userId: string): Promise<boolean> {
    return TenantContext.runWithSystemAccess(async () => {
      const user = await this.prisma.user.findUniqueOrThrow({ where: { id: userId }, include: { role: true, memberships: { where: { status: MembershipStatus.ACTIVE }, select: { companyId: true } } } });
      for (const { companyId } of user.memberships) {
        const there = await resolveRequestUser(this.prisma, user, companyId);
        if (there && (await this.appliesTo(there))) return true;
      }
      return false;
    });
  }

  /**
   * Whether the person may turn two-step off although it has to stay on: it is not known to be their own, so the HR pages
   * ask them to set it up anew. Only in a sign-in with their own password.
   */
  mayRenewTwoStep(userId: string, sessionId: string | undefined): Promise<boolean> {
    return TenantContext.runWithSystemAccess(async () => {
      const login = await this.prisma.user.findUniqueOrThrow({ where: { id: userId }, select: { ...LOGIN_PROOF, memberships: { where: { status: MembershipStatus.ACTIVE }, select: { companyId: true, isHr: true, seesPay: true } } } });
      if (loginProblem(login) !== 'HR_NEEDS_NEW_TWO_STEP' || !(await isOwnSignIn(this.prisma, userId, sessionId))) return false;
      for (const { companyId, isHr, seesPay } of login.memberships) if (isHr || seesPay || (await this.office.isOnIn(companyId))) return true;
      return false;
    });
  }

  /**
   * How the door stands for this sign-in. `idleMs` counts this as a use, less the time the person has not touched the
   * page: loading in the background keeps nothing open. Left out, it only looks.
   */
  look(user: RequestUser, idleMs?: number): Promise<HrDoorView> {
    return TenantContext.runWithSystemAccess(async () => {
      const closed = (state: HrDoorState): HrDoorView => ({ state, openUntil: null, codeUntil: null });
      // The phone apps have no HR pages.
      if (user.appDeviceId) return closed('WEBSITE_ONLY');
      const now = Date.now();
      const session = user.sessionId
        ? await this.prisma.session.findFirst({
            where: { id: user.sessionId, userId: user.id, revokedAt: null },
            select: { createdAt: true, expiresAt: true, hrUsedAt: true, hrCodeAt: true, user: { select: { ...LOGIN_PROOF, mfaEnrolledAt: true } } },
          })
        : null;
      // An access token from before it named its sign-in: the website renews it by itself after a 401.
      if (!session || (session.expiresAt && session.expiresAt.getTime() <= now)) throw new UnauthorizedException();
      if (user.role !== RoleName.OWNER) {
        const problem = loginProblem(session.user);
        if (problem) return closed(STATE_OF[problem]);
      }
      if (!session.user.mfaEnabled) return closed('TWO_STEP_REQUIRED');
      // Two-step set up inside this sign-in proves nothing about who opened it.
      if (session.user.mfaEnrolledAt && session.createdAt < session.user.mfaEnrolledAt) return closed('SIGN_IN_AGAIN');
      if (!session.hrUsedAt || now - session.hrUsedAt.getTime() > LOCK_MS) return closed('LOCKED');

      let usedAt = session.hrUsedAt;
      const thisUse = new Date(now - (idleMs ?? now));
      if (thisUse.getTime() - usedAt.getTime() > USE_EVERY_MS) {
        // Only forward, and only while it is still open: a lock pressed in the same moment stays.
        await this.prisma.session.updateMany({ where: { id: user.sessionId, revokedAt: null, hrUsedAt: { gte: usedAt, lt: thisUse } }, data: { hrUsedAt: thisUse } });
        usedAt = thisUse;
      }
      const codeUntil = session.hrCodeAt ? new Date(session.hrCodeAt.getTime() + CODE_MS) : null;
      return { state: 'OPEN', openUntil: new Date(usedAt.getTime() + LOCK_MS), codeUntil: codeUntil && codeUntil.getTime() > now ? codeUntil : null };
    });
  }

  /** A code was typed now: opens the pages, and steps that need a fresh one. */
  async open(user: RequestUser): Promise<HrDoorView> {
    const now = new Date();
    const opened = await this.write(user, now);
    if (!opened) throw new UnauthorizedException();
    return { state: 'OPEN', openUntil: new Date(now.getTime() + LOCK_MS), codeUntil: new Date(now.getTime() + CODE_MS) };
  }

  async close(user: RequestUser): Promise<void> {
    await this.write(user, null);
  }

  private async write(user: RequestUser, at: Date | null): Promise<boolean> {
    if (!user.sessionId) return false;
    const { count } = await TenantContext.runWithSystemAccess(() =>
      this.prisma.session.updateMany({ where: { id: user.sessionId, userId: user.id, revokedAt: null }, data: { hrUsedAt: at, hrCodeAt: at } }),
    );
    return count === 1;
  }
}
