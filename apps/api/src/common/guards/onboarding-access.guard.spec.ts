import { Controller, ForbiddenException, Get } from '@nestjs/common';
import type { ExecutionContext } from '@nestjs/common';
import { Reflector } from '@nestjs/core';
import { OnboardingStage } from '@prisma/client';
import { Public } from '../decorators/public.decorator';
import { AllowDuringOnboarding } from '../decorators/onboarding-stage.decorator';
import { OnboardingAccessGuard } from './onboarding-access.guard';

@Controller('sample')
class SampleController {
  @Get('products') products() {}
  @Public() @Get('public') open() {}
  @AllowDuringOnboarding() @Get('me') me() {}
  @AllowDuringOnboarding(OnboardingStage.PLAN) @Get('plans') plans() {}
}

function contextFor(handler: keyof SampleController, user?: Record<string, unknown>): ExecutionContext {
  return {
    getType: () => 'http',
    getHandler: () => SampleController.prototype[handler],
    getClass: () => SampleController,
    switchToHttp: () => ({ getRequest: () => ({ user }) }),
  } as unknown as ExecutionContext;
}

const guard = new OnboardingAccessGuard(new Reflector());
const at = (onboardingStage: OnboardingStage, extra: Record<string, unknown> = {}) => ({ id: 'u1', onboardingStage, ...extra });

function refusal(handler: keyof SampleController, user: Record<string, unknown>) {
  try {
    guard.canActivate(contextFor(handler, user));
  } catch (error) {
    expect(error).toBeInstanceOf(ForbiddenException);
    return (error as ForbiddenException).getResponse() as Record<string, unknown>;
  }
  throw new Error('expected a refusal');
}

describe('OnboardingAccessGuard', () => {
  it('serves every route at DONE, and to users without a stage (older tokens)', () => {
    expect(guard.canActivate(contextFor('products', at(OnboardingStage.DONE)))).toBe(true);
    expect(guard.canActivate(contextFor('products', { id: 'u1' }))).toBe(true);
  });

  it('passes public routes, anonymous requests and approved support windows through', () => {
    expect(guard.canActivate(contextFor('open', at(OnboardingStage.SECURITY)))).toBe(true);
    expect(guard.canActivate(contextFor('products', undefined))).toBe(true);
    expect(guard.canActivate(contextFor('products', at(OnboardingStage.SECURITY, { supportSessionId: 's1' })))).toBe(true);
  });

  it.each([OnboardingStage.PROFILE, OnboardingStage.COMPANY, OnboardingStage.PLAN, OnboardingStage.SECURITY, OnboardingStage.SETUP])(
    'denies an undecorated tenant route at %s (default deny)',
    (stage) => {
      expect(refusal('products', at(stage))).toEqual(expect.objectContaining({ code: 'ONBOARDING_INCOMPLETE', details: { stage } }));
    },
  );

  it('explains the SECURITY refusal', () => {
    expect(refusal('products', at(OnboardingStage.SECURITY)).message).toBe('Set up two-step verification to continue.');
  });

  it('serves routes opened for every stage, and stage-specific routes only at that stage', () => {
    expect(guard.canActivate(contextFor('me', at(OnboardingStage.SECURITY)))).toBe(true);
    expect(guard.canActivate(contextFor('me', at(OnboardingStage.PROFILE)))).toBe(true);
    expect(guard.canActivate(contextFor('plans', at(OnboardingStage.PLAN)))).toBe(true);
    expect(refusal('plans', at(OnboardingStage.SECURITY)).code).toBe('ONBOARDING_INCOMPLETE');
  });
});
