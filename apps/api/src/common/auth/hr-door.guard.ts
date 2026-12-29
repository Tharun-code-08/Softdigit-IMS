import { CanActivate, ExecutionContext, Injectable, SetMetadata } from '@nestjs/common';
import { Reflector } from '@nestjs/core';
import type { Request } from 'express';
import type { RequestUser } from '../types/request-user';
import { assertHrCode, HrDoor, hrDoorRefusal } from './hr-door.service';

export const HR_PAGES_KEY = 'hrPages';
export const HR_CODE_KEY = 'hrCode';

/** Marks a controller of the HR pages: whoever sees salaries passes the door first (hr-door.service.ts). */
export const HrPages = () => SetMetadata(HR_PAGES_KEY, true);
/** Marks a step on the HR pages that needs a code typed in the last minutes. */
export const RequireHrCode = () => SetMetadata(HR_CODE_KEY, true);

/** Registered after PermissionsGuard: somebody without the right hears that first, and never about two-step. */
@Injectable()
export class HrDoorGuard implements CanActivate {
  constructor(
    private readonly reflector: Reflector,
    private readonly door: HrDoor,
  ) {}

  async canActivate(context: ExecutionContext): Promise<boolean> {
    const isMarked = (key: string) => this.reflector.getAllAndOverride<boolean>(key, [context.getHandler(), context.getClass()]) === true;
    if (!isMarked(HR_PAGES_KEY)) return true;
    const request = context.switchToHttp().getRequest<Request & { user?: RequestUser }>();
    const { user } = request;
    if (!user || !(await this.door.appliesTo(user))) return true;

    const { state, codeUntil } = await this.door.look(user);
    if (state !== 'OPEN') throw hrDoorRefusal(state);
    user.hrCodeNeeded = !codeUntil;
    if (isMarked(HR_CODE_KEY)) assertHrCode(user);
    return true;
  }
}
