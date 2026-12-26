import { Controller, Get, Header, Req } from '@nestjs/common';
import { ApiBearerAuth, ApiOperation, ApiResponse, ApiTags } from '@nestjs/swagger';
import { Throttle } from '@nestjs/throttler';
import type { Request } from 'express';
import { RequiresModule } from '../../common/config/requires-module.decorator';
import { AllowStaff } from '../../common/decorators/allow-staff.decorator';
import { AuthenticatedOnly } from '../../common/decorators/authenticated-only.decorator';
import { CurrentUser } from '../../common/decorators/current-user.decorator';
import type { RequestUser } from '../../common/types/request-user';
import { HR_APP_LIMIT } from './hr-app-limits';
import { MyProfileAnswerDto, type MyProfileDto } from './my-profile.dto';
import { MyProfileService } from './my-profile.service';

/** The HR app: what is on file about the person themselves. */
@ApiTags('hr-me')
@ApiBearerAuth()
@RequiresModule('employees')
@Throttle(HR_APP_LIMIT)
@AuthenticatedOnly("the caller's own record, by the employee their login is linked to")
@ApiResponse({ status: 400, description: 'Not called from the HR app.' })
@ApiResponse({ status: 401, description: 'PHONE_SIGNED_OUT: this phone was signed out and has no newer sign-in.' })
@ApiResponse({ status: 403, description: 'NOT_AN_EMPLOYEE.' })
@Controller('hr/me/profile')
export class MyProfileController {
  constructor(private readonly profile: MyProfileService) {}

  @AllowStaff()
  @Get()
  @Header('Cache-Control', 'no-store')
  @ApiOperation({ summary: "HR app: the caller's own work, contact, PAN and bank account, with the numbers hidden" })
  @ApiResponse({ status: 200, type: MyProfileAnswerDto })
  get(@CurrentUser() user: RequestUser, @Req() req: Request): Promise<MyProfileDto> {
    return this.profile.get(user, req.headers);
  }
}
