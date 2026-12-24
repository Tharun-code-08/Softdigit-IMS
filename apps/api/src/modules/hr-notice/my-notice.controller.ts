import { Body, Controller, Get, Header, HttpCode, Post, Req } from '@nestjs/common';
import { ApiBearerAuth, ApiBody, ApiOperation, ApiResponse, ApiTags } from '@nestjs/swagger';
import { Throttle } from '@nestjs/throttler';
import type { Request } from 'express';
import { RequiresModule } from '../../common/config/requires-module.decorator';
import { AllowStaff } from '../../common/decorators/allow-staff.decorator';
import { AuthenticatedOnly } from '../../common/decorators/authenticated-only.decorator';
import { CurrentUser } from '../../common/decorators/current-user.decorator';
import type { RequestUser } from '../../common/types/request-user';
import { HR_APP_LIMIT } from '../hr-app/hr-app-limits';
import { NamedFields, type Checked } from '../hr-setup/refusals';
import { AnswerNoticeDto, MyNoticeAnswerDto, type MyNoticeDto } from './my-notice.dto';
import { MyNoticeService } from './my-notice.service';

/** The privacy notice in the HR app. */
@ApiTags('hr-me')
@ApiBearerAuth()
@RequiresModule('employees')
@Throttle(HR_APP_LIMIT)
@AuthenticatedOnly("the caller's own answers, by the employee their login is linked to")
@ApiResponse({ status: 401, description: 'PHONE_SIGNED_OUT: this phone was signed out and has no newer sign-in.' })
@ApiResponse({ status: 403, description: 'NOT_AN_EMPLOYEE, NOT_SWITCHED_ON.' })
@Controller('hr/me/notice')
export class MyNoticeController {
  constructor(private readonly notice: MyNoticeService) {}

  @AllowStaff()
  @Get()
  @Header('Cache-Control', 'no-store')
  @ApiOperation({ summary: "HR app: the privacy notice in force, and the person's own answers" })
  @ApiResponse({ status: 200, type: MyNoticeAnswerDto })
  @ApiResponse({ status: 400, description: 'Not called from the HR app.' })
  get(@CurrentUser() user: RequestUser, @Req() req: Request): Promise<MyNoticeDto | null> {
    return this.notice.get(user, req.headers);
  }

  @AllowStaff()
  @Post('answers')
  @HttpCode(200)
  @Header('Cache-Control', 'no-store')
  @ApiOperation({ summary: 'HR app: answer the notice, the question about the bank account, or both' })
  @ApiBody({ type: AnswerNoticeDto })
  @ApiResponse({ status: 200, type: MyNoticeAnswerDto })
  @ApiResponse({ status: 400, description: 'NO_ANSWER, or details.field names the field that is wrong. Without both: not called from the HR app.' })
  @ApiResponse({ status: 409, description: 'KEY_USED, NOTICE_CHANGED: load the notice again. BANK_ON_PAPER: under 18.' })
  @ApiResponse({ status: 429, description: 'TOO_MANY.' })
  answer(@CurrentUser() user: RequestUser, @Req() req: Request, @Body(new NamedFields(AnswerNoticeDto)) body: Checked<AnswerNoticeDto>): Promise<MyNoticeDto | null> {
    return this.notice.answer(user, req.headers, body);
  }
}
