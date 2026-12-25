import { Controller, Get, Header, HttpCode, Param, Post, Req } from '@nestjs/common';
import { ApiBearerAuth, ApiOperation, ApiResponse, ApiTags } from '@nestjs/swagger';
import { Throttle } from '@nestjs/throttler';
import type { Request } from 'express';
import { RequiresModule } from '../../common/config/requires-module.decorator';
import { AllowStaff } from '../../common/decorators/allow-staff.decorator';
import { AuthenticatedOnly } from '../../common/decorators/authenticated-only.decorator';
import { CurrentUser } from '../../common/decorators/current-user.decorator';
import type { RequestUser } from '../../common/types/request-user';
import { HR_APP_LIMIT } from '../hr-app/hr-app-limits';
import { HrSetupAnswer } from '../hr-setup/hr-setup.dto';
import { MyNoticesAnswerDto, type MyNoticeDto } from './my-notices.dto';
import { MyNoticesService } from './my-notices.service';

/** The HR app: what a person is told about themselves. */
@ApiTags('hr-me')
@ApiBearerAuth()
@RequiresModule('employees')
@Throttle(HR_APP_LIMIT)
@AuthenticatedOnly("the caller's own notices, by the employee their login is linked to")
@ApiResponse({ status: 400, description: 'Not called from the HR app.' })
@ApiResponse({ status: 401, description: 'PHONE_SIGNED_OUT: this phone was signed out and has no newer sign-in.' })
@ApiResponse({ status: 403, description: 'NOT_AN_EMPLOYEE, MESSAGES_OFF.' })
@Controller('hr/me/notices')
export class MyNoticesController {
  constructor(private readonly notices: MyNoticesService) {}

  @AllowStaff()
  @Get()
  @Header('Cache-Control', 'no-store')
  @ApiOperation({ summary: "HR app: what others did that concerns the caller, and what became of the caller's days" })
  @ApiResponse({ status: 200, type: MyNoticesAnswerDto })
  list(@CurrentUser() user: RequestUser, @Req() req: Request): Promise<MyNoticeDto[]> {
    return this.notices.list(user, req.headers);
  }

  @AllowStaff()
  @Post(':id/opened')
  @HttpCode(200)
  @Header('Cache-Control', 'no-store')
  @ApiOperation({ summary: 'HR app: the caller has opened a notice, so it is not new any more. Also when it was opened before, or is not shown any more' })
  @ApiResponse({ status: 200, type: HrSetupAnswer })
  opened(@CurrentUser() user: RequestUser, @Req() req: Request, @Param('id') id: string): Promise<void> {
    return this.notices.markOpened(user, req.headers, id);
  }
}
