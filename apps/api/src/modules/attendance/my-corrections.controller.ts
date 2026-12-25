import { Body, Controller, Get, Header, HttpCode, Param, ParseUUIDPipe, Post, Req } from '@nestjs/common';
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
import { AskCorrectionDto, MyCorrectionAnswerDto, MyCorrectionsAnswerDto, type MyCorrectionDto } from './my-corrections.dto';
import { MyCorrectionsService } from './my-corrections.service';

/** The HR app: a person asks HR to correct one of their own days. */
@ApiTags('hr-me')
@ApiBearerAuth()
@RequiresModule('employees')
@Throttle(HR_APP_LIMIT)
@AuthenticatedOnly("the caller's own requests, by the employee their login is linked to")
@ApiResponse({ status: 401, description: 'PHONE_SIGNED_OUT: this phone was signed out and has no newer sign-in.' })
@ApiResponse({ status: 403, description: 'NOT_AN_EMPLOYEE, ATTENDANCE_OFF.' })
@Controller('hr/me/corrections')
export class MyCorrectionsController {
  constructor(private readonly corrections: MyCorrectionsService) {}

  @AllowStaff()
  @Get()
  @Header('Cache-Control', 'no-store')
  @ApiOperation({ summary: "HR app: what the caller has asked for in the last 12 months, with the answers. The newest comes first" })
  @ApiResponse({ status: 200, type: MyCorrectionsAnswerDto })
  @ApiResponse({ status: 400, description: 'Not called from the HR app.' })
  list(@CurrentUser() user: RequestUser, @Req() req: Request): Promise<{ data: MyCorrectionDto[]; meta: { firstDay: string } }> {
    return this.corrections.list(user, req.headers);
  }

  @AllowStaff()
  @Post()
  @Header('Cache-Control', 'no-store')
  @ApiOperation({ summary: 'HR app: ask HR to correct the times of a day. Only the answer of HR can change the day. A key that was sent before answers with the request it made' })
  @ApiBody({ type: AskCorrectionDto })
  @ApiResponse({ status: 201, type: MyCorrectionAnswerDto })
  @ApiResponse({ status: 400, description: 'details.field names the field that is wrong. Without it: not called from the HR app.' })
  @ApiResponse({ status: 409, description: 'KEY_USED (the key with other content), ALREADY_ASKED (a request for this day waits: details.id), TOO_FAR_BACK (details.firstDay), NOT_WORKING_THEN, ATTENDANCE_NOT_STARTED.' })
  ask(@CurrentUser() user: RequestUser, @Req() req: Request, @Body(new NamedFields(AskCorrectionDto)) body: Checked<AskCorrectionDto>): Promise<MyCorrectionDto> {
    return this.corrections.ask(user, req.headers, body);
  }

  @AllowStaff()
  @Post(':id/cancel')
  @HttpCode(200)
  @Header('Cache-Control', 'no-store')
  @ApiOperation({ summary: 'HR app: take a request back while nobody has decided about it' })
  @ApiResponse({ status: 200, type: MyCorrectionAnswerDto, description: 'Also when it was taken back before.' })
  @ApiResponse({ status: 404, description: 'REQUEST_NOT_FOUND: this person has no such request.' })
  @ApiResponse({ status: 409, description: 'ALREADY_DECIDED: details says status, by and at.' })
  cancel(@CurrentUser() user: RequestUser, @Req() req: Request, @Param('id', new ParseUUIDPipe()) id: string): Promise<MyCorrectionDto> {
    return this.corrections.cancel(user, req.headers, id);
  }
}
