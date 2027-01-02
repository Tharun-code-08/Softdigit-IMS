import { CanActivate, ExecutionContext, ForbiddenException, Injectable } from '@nestjs/common';
import type { Request } from 'express';
import type { RequestUser } from '@/common/types/request-user';
import { SubscriptionService } from '../subscription.service';

const READ_METHODS = new Set(['GET', 'HEAD', 'OPTIONS']);

/**
 * Routes that stay writable on an expired plan: signing in/out, paying,
 * personal settings and notifications, and taking data out (backups, exports,
 * PDFs). So are confirming it is you, your own mobile number and asking for
 * your account to be deleted: they belong to the person, not to the plan.
 *
 * The sign-up steps (/welcome) are paying too: the first checkout makes a placeholder workspace that reads as an ended
 * trial until the money arrives, and refusing these calls left that person unable to pay, change plan or start the
 * free trial. WelcomeService limits each of them to the caller's own sign-up (the step they are on, their own checkout).
 */
const ALWAYS_WRITABLE = [
  '/api/v1/auth',
  '/api/v1/welcome',
  '/api/v1/billing',
  '/api/v1/platform',
  '/api/v1/notifications',
  '/api/v1/devices',
  '/api/v1/users/me',
  '/api/v1/me/step-up',
  '/api/v1/me/phone',
  '/api/v1/me/account-deletion',
  '/api/v1/email-preferences',
  '/api/v1/backups',
  '/api/v1/export',
  '/api/v1/pdf',
];

/**
 * Shutting somebody out always works, without renewing first: revoking a leaked API key (B6.2a), blocking a staff login,
 * signing a lost phone out, taking the HR role or the sight of salaries away, switching a user off, cancelling an
 * invitation. Letting somebody in does not.
 */
const ALWAYS_WRITABLE_PATTERNS = [
  /^\/api\/v1\/api-access\/keys\/[^/]+\/revoke$/,
  /^\/api\/v1\/users\/([^/]+\/switch-off|invitations\/[^/]+)$/,
  /^\/api\/v1\/staff-logins\/[^/]+\/(block|phones\/[^/]+\/sign-out)$/,
  /^\/api\/v1\/hr-roles\/([^/]+\/(take|salaries\/refuse)|invitations\/[^/]+)$/,
  // These only read: a file of an employee, which is never sent to a plain link, and the list, whose export is recorded.
  /^\/api\/v1\/employees\/([^/]+\/documents\/[^/]+\/open|exported)$/,
];

/** Check-ins of staff and their photos: taken for 30 days after the plan or trial has ended, so that nobody loses pay over a bill. */
const CHECK_IN = /^\/api\/v1\/hr\/me\/punches(\/[^/]+\/photo)?$/;

/**
 * An expired subscription (after the grace period) makes the organisation
 * read-only: users can sign in and view everything, but creating or changing
 * documents is refused until they renew. Unauthenticated/public routes and
 * platform-wide users are not affected.
 */
@Injectable()
export class SubscriptionWriteGuard implements CanActivate {
  constructor(private readonly subscriptions: SubscriptionService) {}

  async canActivate(context: ExecutionContext): Promise<boolean> {
    if (context.getType() !== 'http') return true;
    if (process.env.SUBSCRIPTION_READ_ONLY_ENFORCED === 'false') return true;
    const req = context.switchToHttp().getRequest<Request & { user?: RequestUser }>();
    if (READ_METHODS.has(req.method)) return true;
    const companyId = req.user?.companyId;
    if (!companyId) return true;
    const path = (req.originalUrl ?? req.url ?? '').split('?')[0];
    if (ALWAYS_WRITABLE.some((prefix) => path === prefix || path.startsWith(`${prefix}/`))) return true;
    if (ALWAYS_WRITABLE_PATTERNS.some((pattern) => pattern.test(path))) return true;

    const reason = await this.subscriptions.writeBlockReason(companyId);
    if (reason) {
      if (req.method === 'POST' && CHECK_IN.test(path) && (await this.subscriptions.endedLately(companyId))) return true;
      const { plan } = await this.subscriptions.entitlements(companyId);
      throw new ForbiddenException({ code: 'SUBSCRIPTION_READ_ONLY', message: reason, details: { plan } });
    }
    return true;
  }
}
