import { ForbiddenException, Injectable, UnauthorizedException } from '@nestjs/common';
import { MembershipStatus, RoleName } from '@prisma/client';
import { PrismaService } from '../../prisma/prisma.service';
import { TenantContext } from '../tenant/tenant-context';
import type { RequestUser } from '../types/request-user';
import { MOBILE_APP_CLIENT } from './app-session';
import { HrOffice, hrRefusal } from './hr-office.service';
import { resolveRequestUser } from './membership-resolver';
import { hasRealEmail } from './no-email';
import { isOwnSignIn, LOGIN_PROOF, loginProblem, type LoginProblem } from './pay-logins';
import { holdsPermission, OWNER_GRANTED_PERMISSIONS } from './permission-catalog';

export const HR_CODE_MINUTES = 5;
const CODE_MS = HR_CODE_MINUTES * 60_000;

export type HrDoorState = 'OPEN' | 'SIGN_IN_AGAIN' | 'EMAIL_REQUIRED' | 'OWN_PASSWORD_REQUIRED' | 'TWO_STEP_REQUIRED' | 'NEW_TWO_STEP_REQUIRED' | 'OTHER_SIGN_IN_REQUIRED' | 'WEBSITE_ONLY';
const STATE_OF: Record<LoginProblem, HrDoorState> = {
  HR_NEEDS_EMAIL: 'EMAIL_REQUIRED', HR_NEEDS_OWN_PASSWORD: 'OWN_PASSWORD_REQUIRED', HR_NEEDS_TWO_STEP: 'TWO_STEP_REQUIRED', HR_NEEDS_NEW_TWO_STEP: 'NEW_TWO_STEP_REQUIRED',
};
export type HrDoorView = {
  state: HrDoorState;
  /** Until when steps that need a fresh code go through. */
  codeUntil: Date | null;
};

/** Each text is enough alone: an older desktop app shows only that. */
const REFUSALS = {
  WEBSITE_ONLY: ['HR_WEBSITE_ONLY', 'HR works on the website. Open it in the browser.'],
  TWO_STEP_REQUIRED: ['HR_TWO_STEP_REQUIRED', 'HR needs two-step verification. Sign in with your email and password, turn it on in your account settings, then sign in once more.'],
  EMAIL_REQUIRED: ['HR_NEEDS_EMAIL', 'Your login has no email address yet. HR needs one.'],
  OWN_PASSWORD_REQUIRED: ['HR_NEEDS_OWN_PASSWORD', 'You can see salaries, so first show that this login is yours alone: sign out, choose a new password with "Forgot password", and sign in with it.'],
  NEW_TWO_STEP_REQUIRED: ['HR_NEEDS_NEW_TWO_STEP', 'Set up two-step verification again: sign in with your email and password, turn it off and on in your account settings, then sign in once more.'],
  SIGN_IN_AGAIN: ['HR_SIGN_IN_AGAIN', 'Sign in once more to open HR.'],
  OTHER_SIGN_IN_REQUIRED: ['HR_NEEDS_OTHER_SIGN_IN', 'To open HR, sign in with your email and password or with Google, or use your authenticator app for the second step. No password yet? Use "Forgot password".'],
} as const;

const SIGN_IN_ONCE_MORE = { code: 'SIGN_IN_AGAIN', message: 'For this, sign out and sign in once more.' };

export function hrDoorRefusal(state: Exclude<HrDoorState, 'OPEN'>) {
  const [code, message] = REFUSALS[state];
  return hrRefusal(code, message);
}

/** For a step that depends on what is sent, such as changing a bank account. HrDoorGuard has worked out whether a code is needed. */
export function assertHrCode(user: Pick<RequestUser, 'hrCodeNeeded'>): void {
  if (user.hrCodeNeeded) throw hrRefusal('HR_CODE_REQUIRED', 'This step needs your code again. Open HR and type it there.');
}

/**
 * The door of the HR pages, for the Owner, HR and everybody who sees salaries, in a company with an HR role. A sign-in
 * passes when the person has two-step and it is newer than that two-step; no code is asked to open the pages. The login
 * must also be proven to be the person's own (pay-logins.ts); not the Owner's, which nobody else can change. Everybody
 * else passes freely. Steps marked @RequireHrCode still ask for a code, and it counts for the sign-in it was typed in.
 *
 * The phone app of the business passes the same door, and its sign-in must also say what its two-step check was passed
 * with: a phone stays signed in for months. The HR app has no HR pages. A mobile number and a code to the same number
 * prove one thing, so that sign-in does not open HR, does not set up another way to sign in, and makes no logins (assertMayAddWayIn).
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

  /** How the door stands for this sign-in. */
  look(user: RequestUser): Promise<HrDoorView> {
    return TenantContext.runWithSystemAccess(async () => {
      const closed = (state: HrDoorState): HrDoorView => ({ state, codeUntil: null });
      const now = Date.now();
      const session = user.sessionId
        ? await this.prisma.session.findFirst({
            where: { id: user.sessionId, userId: user.id, revokedAt: null },
            select: { createdAt: true, expiresAt: true, hrCodeAt: true, client: true, secondStep: true, user: { select: { ...LOGIN_PROOF, mfaEnrolledAt: true } } },
          })
        : null;
      // An access token from before it named its sign-in: the website renews it by itself after a 401.
      if (!session || (session.expiresAt && session.expiresAt.getTime() <= now)) throw new UnauthorizedException();
      if (user.appDeviceId && session.client !== MOBILE_APP_CLIENT) return closed('WEBSITE_ONLY');
      if (user.role !== RoleName.OWNER) {
        const problem = loginProblem(session.user);
        if (problem) return closed(STATE_OF[problem]);
      }
      if (!session.user.mfaEnabled) return closed('TWO_STEP_REQUIRED');
      // Two-step set up inside this sign-in proves nothing about who opened it.
      if (session.user.mfaEnrolledAt && session.createdAt < session.user.mfaEnrolledAt) return closed('SIGN_IN_AGAIN');
      if (user.appDeviceId && !session.secondStep) return closed('SIGN_IN_AGAIN');
      if (session.secondStep === 'same_phone') return closed('OTHER_SIGN_IN_REQUIRED');
      const codeUntil = session.hrCodeAt ? new Date(session.hrCodeAt.getTime() + CODE_MS) : null;
      return { state: 'OPEN', codeUntil: codeUntil && codeUntil.getTime() > now ? codeUntil : null };
    });
  }

  /**
   * Before a sign-in adds or changes a way to sign in, of the person or of somebody else: an authenticator app, backup
   * codes, Google, a password, an email address, a login or its role. Whoever has no email has no other way to sign in,
   * and does not reach HR without one. A phone signed in before sign-ins kept their second step signs in once more, and so
   * does one whose sign-in came back by itself: nobody proved anything there.
   */
  async assertMayAddWayIn(user: Pick<RequestUser, 'id' | 'sessionId'>): Promise<void> {
    const problem = await this.wayInProblem(user);
    if (problem) throw new ForbiddenException(problem);
  }

  /** The same without a refusal: so that somebody can be told before they fill in a form. */
  async mayAddWayIn(user: Pick<RequestUser, 'id' | 'sessionId'>): Promise<boolean> {
    return (await this.wayInProblem(user)) === null;
  }

  private async wayInProblem(user: Pick<RequestUser, 'id' | 'sessionId'>): Promise<{ code: string; message: string } | null> {
    if (!user.sessionId) return null;
    const session = await TenantContext.runWithSystemAccess(() =>
      this.prisma.session.findFirst({
        where: { id: user.sessionId, userId: user.id },
        select: { createdAt: true, client: true, secondStep: true, restoredFromId: true, user: { select: { email: true, mfaEnabled: true, mfaEnrolledAt: true } } },
      }),
    );
    if (session?.restoredFromId) return SIGN_IN_ONCE_MORE;
    if (!session || !hasRealEmail(session.user.email)) return null;
    const { mfaEnabled, mfaEnrolledAt } = session.user;
    const keptNone = session.client !== null && session.secondStep === null && mfaEnabled && !(mfaEnrolledAt && session.createdAt < mfaEnrolledAt);
    if (keptNone) return SIGN_IN_ONCE_MORE;
    if (session.secondStep !== 'same_phone') return null;
    return {
      code: 'SIGN_IN_OTHER_WAY',
      message: 'You signed in with your mobile number. For this, sign in with your email and password or with Google first. No password yet? Use "Forgot password".',
    };
  }

  /** A code was typed now: steps that need a fresh one go through. */
  async open(user: RequestUser): Promise<HrDoorView> {
    const now = new Date();
    if (!(await this.writeCodeTime(user, now))) throw new UnauthorizedException();
    return { state: 'OPEN', codeUntil: new Date(now.getTime() + CODE_MS) };
  }

  async forgetCode(user: RequestUser): Promise<void> {
    await this.writeCodeTime(user, null);
  }

  private async writeCodeTime(user: RequestUser, at: Date | null): Promise<boolean> {
    if (!user.sessionId) return false;
    const { count } = await TenantContext.runWithSystemAccess(() =>
      this.prisma.session.updateMany({ where: { id: user.sessionId, userId: user.id, revokedAt: null }, data: { hrCodeAt: at } }),
    );
    return count === 1;
  }
}
