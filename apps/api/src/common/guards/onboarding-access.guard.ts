import { CanActivate, ExecutionContext, ForbiddenException, Injectable } from '@nestjs/common';
import { Reflector } from '@nestjs/core';
import { OnboardingStage } from '@prisma/client';
import { IS_PUBLIC_KEY } from '../decorators/public.decorator';
import { ONBOARDING_STAGES_KEY } from '../decorators/onboarding-stage.decorator';
import { ONBOARDING_INCOMPLETE } from '../auth/onboarding-stage';
import type { RequestUser } from '../types/request-user';

const MESSAGES: Partial<Record<OnboardingStage, string>> = {
  [OnboardingStage.SECURITY]: 'Set up two-step verification to continue.',
};

/**
 * Keeps signed-in users who have not finished onboarding inside it. Registered
 * right after JwtAuthGuard, so req.user is loaded and its stage is the current
 * database value (JwtStrategy re-reads the user on every request).
 *
 * Default deny: while a user's stage is not DONE, only routes marked
 * @AllowDuringOnboarding for that stage are served. Public routes, requests
 * without a user and approved support diagnostic windows pass through.
 * Refusals are 403 { code: 'ONBOARDING_INCOMPLETE', details: { stage } }.
 */
@Injectable()
export class OnboardingAccessGuard implements CanActivate {
  constructor(private readonly reflector: Reflector) {}

  canActivate(context: ExecutionContext): boolean {
    if (context.getType() !== 'http') return true;
    const isPublic = this.reflector.getAllAndOverride<boolean>(IS_PUBLIC_KEY, [
      context.getHandler(),
      context.getClass(),
    ]);
    if (isPublic) return true;

    const user = context.switchToHttp().getRequest().user as RequestUser | undefined;
    if (!user || user.supportSessionId) return true;
    const stage = user.onboardingStage ?? OnboardingStage.DONE;
    if (stage === OnboardingStage.DONE) return true;

    const allowed = this.reflector.getAllAndOverride<OnboardingStage[]>(ONBOARDING_STAGES_KEY, [
      context.getHandler(),
      context.getClass(),
    ]);
    if (allowed?.includes(stage)) return true;

    throw new ForbiddenException({
      statusCode: 403,
      code: ONBOARDING_INCOMPLETE,
      details: { stage },
      message: MESSAGES[stage] ?? 'Finish setting up your workspace to continue.',
    });
  }
}
