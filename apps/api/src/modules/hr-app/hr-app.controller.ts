import { Controller, Get, Header, Req } from '@nestjs/common';
import { ApiBearerAuth, ApiOperation, ApiResponse, ApiTags } from '@nestjs/swagger';
import { Throttle } from '@nestjs/throttler';
import type { Request } from 'express';
import { AllowAfterLastDay } from '../../common/decorators/after-last-day.decorator';
import { AllowStaff } from '../../common/decorators/allow-staff.decorator';
import { CurrentUser } from '../../common/decorators/current-user.decorator';
import type { RequestUser } from '../../common/types/request-user';
import { HR_APP_LIMIT } from './hr-app-limits';
import { HrAppStartAnswerDto, type HrAppStartDto } from './hr-app.dto';
import { HrAppService } from './hr-app.service';

@ApiTags('hr-app')
@ApiBearerAuth()
@Controller('hr-app')
export class HrAppController {
  constructor(private readonly hrApp: HrAppService) {}

  @AllowStaff()
  @AllowAfterLastDay('SEND')
  @Throttle(HR_APP_LIMIT)
  @Get('start')
  @Header('Cache-Control', 'no-store')
  @ApiOperation({ summary: 'HR app: who is signed in, their companies and employee record, and how this phone stands. Notes the phone.' })
  @ApiResponse({ status: 200, type: HrAppStartAnswerDto })
  @ApiResponse({ status: 400, description: 'Not called from the HR app.' })
  @ApiResponse({ status: 401, description: 'PHONE_SIGNED_OUT: this phone was signed out and has no newer sign-in.' })
  @ApiResponse({ status: 426, description: 'APP_TOO_OLD: details.minVersion names the oldest version that is served.' })
  start(@CurrentUser() user: RequestUser, @Req() req: Request): Promise<HrAppStartDto> {
    return this.hrApp.start(user, req.headers);
  }
}
