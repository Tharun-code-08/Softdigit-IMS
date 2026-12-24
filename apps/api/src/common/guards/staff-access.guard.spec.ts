import { Controller, ForbiddenException, Get } from '@nestjs/common';
import type { ExecutionContext } from '@nestjs/common';
import { Reflector } from '@nestjs/core';
import { RoleName } from '@prisma/client';
import { HrPages } from '../auth/hr-door.guard';
import { AllowAfterLastDay } from '../decorators/after-last-day.decorator';
import { AllowHrAlone } from '../decorators/allow-hr-alone.decorator';
import { AllowStaff } from '../decorators/allow-staff.decorator';
import { Public } from '../decorators/public.decorator';
import { StaffAccessGuard } from './staff-access.guard';

@Controller('sample')
class SampleController {
  @Get('assistant') assistant() {}
  @Public() @Get('public') open() {}
  @AllowStaff() @Get('me') me() {}
  @AllowHrAlone() @Get('config') config() {}
  @HrPages() @Get('employees') employees() {}
  @AllowStaff() @AllowAfterLastDay('SEND') @Get('send') send() {}
  @AllowStaff() @AllowAfterLastDay('LEAVE') @Get('leave') leave() {}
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
  it('lets somebody who works for HR alone into the HR pages and the few shared addresses, and nowhere else', () => {
    const hrAlone = { ...staff, isHr: true };
    for (const open of ['me', 'config', 'employees', 'open'] as const) expect(guard.canActivate(contextFor(open, hrAlone))).toBe(true);
    expect(() => guard.canActivate(contextFor('assistant', hrAlone))).toThrow('works only for HR');
    for (const closed of ['config', 'employees'] as const) expect(() => guard.canActivate(contextFor(closed, staff))).toThrow('only in the HR app');
  });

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

  describe('after the last day of its person', () => {
    // The last day is 31 December in India.
    const ends = { workEndedAt: new Date('2027-01-01T00:00+05:30'), sendsUntil: new Date('2027-01-03T00:00+05:30') };
    const leaver = { ...staff, ...ends };
    const at = (text: string) => jest.useFakeTimers({ now: new Date(`${text}+05:30`) });
    const answer = (handler: Parameters<typeof contextFor>[0], user: Record<string, unknown> = leaver) => {
      try {
        return guard.canActivate(contextFor(handler, user)) && 'open';
      } catch (error) {
        const { statusCode, code } = (error as ForbiddenException).getResponse() as { statusCode: number; code: string };
        return `${statusCode} ${code}`;
      }
    };
    afterEach(() => { jest.useRealTimers(); });

    it('keeps everything open until the end of that day', () => {
      at('2026-12-31T23:59:59');
      for (const open of ['me', 'send', 'leave', 'open'] as const) expect(answer(open)).toBe('open');
      expect(answer('assistant')).toBe('403 STAFF_NOT_ALLOWED');
    });

    it('then only sends and leaves for two days, and after that only leaves', () => {
      at('2027-01-01T00:00');
      expect(['me', 'send', 'leave', 'open', 'assistant'].map((route) => answer(route as 'me'))).toEqual(['403 ACCESS_ENDED', 'open', 'open', 'open', '403 ACCESS_ENDED']);
      at('2027-01-02T23:59:59');
      expect(answer('send')).toBe('open');
      at('2027-01-03T00:00');
      expect(['me', 'send', 'leave', 'open'].map((route) => answer(route as 'me'))).toEqual(['403 ACCESS_ENDED', '401 ACCESS_ENDED', 'open', 'open']);
    });

    it('closes the HR pages to somebody who worked for HR alone', () => {
      at('2027-01-01T09:00');
      for (const closed of ['employees', 'config'] as const) expect(answer(closed, { ...leaver, isHr: true })).toBe('403 ACCESS_ENDED');
    });
  });

  it.each(Object.values(RoleName).filter((role) => role !== 'STAFF'))('leaves %s as it was', (role) => {
    expect(guard.canActivate(contextFor('assistant', { id: 'u2', role }))).toBe(true);
  });

  it('passes requests without a user, and anything that is not HTTP', () => {
    expect(guard.canActivate(contextFor('assistant'))).toBe(true);
    expect(guard.canActivate(contextFor('assistant', staff, 'ws'))).toBe(true);
  });
});
