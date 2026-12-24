import { CanActivate, ExecutionContext, ForbiddenException, Injectable } from '@nestjs/common';
import { Reflector } from '@nestjs/core';
import { RoleName } from '@prisma/client';
import { accessEnded, signInEnded } from '../auth/hr-app-refusals';
import { HR_PAGES_KEY } from '../auth/hr-door.guard';
import { AFTER_LAST_DAY_KEY, type AfterLastDay } from '../decorators/after-last-day.decorator';
import { ALLOW_HR_ALONE_KEY } from '../decorators/allow-hr-alone.decorator';
import { ALLOW_STAFF_KEY } from '../decorators/allow-staff.decorator';
import { IS_PUBLIC_KEY } from '../decorators/public.decorator';
import type { RequestUser } from '../types/request-user';

export const STAFF_NOT_ALLOWED = 'STAFF_NOT_ALLOWED';

/**
 * Staff logins (role STAFF) use only the HR app. Many routes ask for no permission, because everyone
 * who signs in today is a paid user of the company, so a role without permissions is not closed.
 *
 * Default deny: a staff login is served only public routes and routes marked @AllowStaff. Somebody who works for HR alone
 * has the staff role with the HR mark: they also reach the HR pages and the few routes marked @AllowHrAlone. After the last
 * day of its person a staff login reaches only the routes marked @AllowAfterLastDay.
 * Every other role passes through. Registered right after OnboardingAccessGuard, so req.user
 * holds the role in the company the request works in.
 */
@Injectable()
export class StaffAccessGuard implements CanActivate {
  constructor(private readonly reflector: Reflector) {}

  canActivate(context: ExecutionContext): boolean {
    if (context.getType() !== 'http') return true;
    const targets = [context.getHandler(), context.getClass()];
    if (this.reflector.getAllAndOverride<boolean>(IS_PUBLIC_KEY, targets)) return true;

    const user = context.switchToHttp().getRequest().user as RequestUser | undefined;
    if (user?.role !== RoleName.STAFF) return true;
    this.assertStillOpen(user, this.reflector.getAllAndOverride<AfterLastDay>(AFTER_LAST_DAY_KEY, targets));
    if (this.reflector.getAllAndOverride<boolean>(ALLOW_STAFF_KEY, targets)) return true;
    if (user.isHr && [HR_PAGES_KEY, ALLOW_HR_ALONE_KEY].some((key) => this.reflector.getAllAndOverride<boolean>(key, targets))) return true;

    throw new ForbiddenException({
      statusCode: 403,
      code: STAFF_NOT_ALLOWED,
      message: user.isHr ? 'This login works only for HR.' : 'This login works only in the HR app.',
    });
  }

  /** By the time itself: the login is closed up to an hour later, by a job. */
  private assertStillOpen({ workEndedAt, sendsUntil }: RequestUser, open?: AfterLastDay): void {
    const now = new Date();
    if (!workEndedAt || workEndedAt > now || open === 'LEAVE') return;
    if (open !== 'SEND') throw accessEnded();
    if (!sendsUntil || sendsUntil <= now) throw signInEnded('ACCESS_ENDED');
  }
}
