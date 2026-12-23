import { Controller, ForbiddenException, Get } from '@nestjs/common';
import type { ExecutionContext } from '@nestjs/common';
import { Reflector } from '@nestjs/core';
import { RoleName } from '@prisma/client';
import { AllowStaff } from '../decorators/allow-staff.decorator';
import { Public } from '../decorators/public.decorator';
import { StaffAccessGuard } from './staff-access.guard';

@Controller('sample')
class SampleController {
  @Get('assistant') assistant() {}
  @Public() @Get('public') open() {}
  @AllowStaff() @Get('me') me() {}
}

function contextFor(handler: keyof SampleController, user?: Record<string, unknown>, type = 'http'): ExecutionContext {
  return {
    getType: () => type,
    getHandler: () => SampleController.prototype[handler],
    getClass: () => SampleController,
    switchToHttp: () => ({ getRequest: () => ({ user }) }),
  } as unknown as ExecutionContext;
}

const guard = new StaffAccessGuard(new Reflector());
const staff = { id: 'u1', role: RoleName.STAFF, permissions: [] };

describe('StaffAccessGuard', () => {
  it('refuses a staff login every route that is not marked for staff, with its own code', () => {
    let refusal: unknown;
    try {
      guard.canActivate(contextFor('assistant', staff));
    } catch (error) {
      refusal = error;
    }
    expect(refusal).toBeInstanceOf(ForbiddenException);
    expect((refusal as ForbiddenException).getResponse()).toMatchObject({ statusCode: 403, code: 'STAFF_NOT_ALLOWED' });
  });

  it('refuses even a staff login that somehow holds every permission', () => {
    expect(() => guard.canActivate(contextFor('assistant', { ...staff, permissions: ['*'] }))).toThrow(ForbiddenException);
  });

  it('serves staff the marked and the public routes', () => {
    expect(guard.canActivate(contextFor('me', staff))).toBe(true);
    expect(guard.canActivate(contextFor('open', staff))).toBe(true);
  });

  it.each(Object.values(RoleName).filter((role) => role !== 'STAFF'))('leaves %s as it was', (role) => {
    expect(guard.canActivate(contextFor('assistant', { id: 'u2', role }))).toBe(true);
  });

  it('passes requests without a user, and anything that is not HTTP', () => {
    expect(guard.canActivate(contextFor('assistant'))).toBe(true);
    expect(guard.canActivate(contextFor('assistant', staff, 'ws'))).toBe(true);
  });
});
