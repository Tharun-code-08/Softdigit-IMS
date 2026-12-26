import { Body, Controller, Get, Header, HttpCode, Param, Post, Req } from '@nestjs/common';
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
import { IdPipe } from './leave-fields';
import { AskCountAnswerDto, LeaveAskDto, MyLeaveAnswerDto, MyLeaveDetailAnswerDto, MyLeavePageAnswerDto, SendLeaveDto, type AskCountDto, type MyLeaveDetailDto, type MyLeaveDto, type MyLeavePageDto } from './my-leave.dto';
import { MyLeaveService } from './my-leave.service';

const CANNOT = 'TYPE_NOT_OFFERED, NOT_WORKING_THEN, OVERLAPS (details.requestId and date), NOTHING_TO_COUNT, TOO_FAR_BACK (details.firstDay).';

/** The HR app: the leave of the person. */
@ApiTags('hr-me')
@ApiBearerAuth()
@RequiresModule('employees')
@Throttle(HR_APP_LIMIT)
@AuthenticatedOnly("the caller's own leave, by the employee their login is linked to")
@ApiResponse({ status: 400, description: 'details.field names the field that is wrong. Without it: not called from the HR app.' })
@ApiResponse({ status: 401, description: 'PHONE_SIGNED_OUT: this phone was signed out and has no newer sign-in.' })
@ApiResponse({ status: 403, description: 'NOT_AN_EMPLOYEE, LEAVE_OFF.' })
@Controller('hr/me/leave')
export class MyLeaveController {
  constructor(private readonly leave: MyLeaveService) {}

  @AllowStaff()
  @Get()
  @Header('Cache-Control', 'no-store')
  @ApiOperation({ summary: 'HR app: what the caller has left of each type of leave, and their requests' })
  @ApiResponse({ status: 200, type: MyLeavePageAnswerDto })
  list(@CurrentUser() user: RequestUser, @Req() req: Request): Promise<MyLeavePageDto> {
    return this.leave.list(user, req.headers);
  }

  @AllowStaff()
  @Post('preview')
  @HttpCode(200)
  @Header('Cache-Control', 'no-store')
  @ApiOperation({ summary: 'HR app: what leave would take, and who would decide. Nothing is saved' })
  @ApiBody({ type: LeaveAskDto })
  @ApiResponse({ status: 200, type: AskCountAnswerDto })
  @ApiResponse({ status: 409, description: CANNOT })
  preview(@CurrentUser() user: RequestUser, @Req() req: Request, @Body(new NamedFields(LeaveAskDto)) body: Checked<LeaveAskDto>): Promise<AskCountDto> {
    return this.leave.preview(user, req.headers, body);
  }

  @AllowStaff()
  @Post()
  @Header('Cache-Control', 'no-store')
  @ApiOperation({ summary: 'HR app: ask for leave. A key that was sent before answers with the request it made' })
  @ApiBody({ type: SendLeaveDto })
  @ApiResponse({ status: 201, type: MyLeaveAnswerDto })
  @ApiResponse({ status: 409, description: `KEY_USED (the key with other content), NOT_ENOUGH_LEAVE, ${CANNOT}` })
  ask(@CurrentUser() user: RequestUser, @Req() req: Request, @Body(new NamedFields(SendLeaveDto)) body: Checked<SendLeaveDto>): Promise<MyLeaveDto> {
    return this.leave.ask(user, req.headers, body);
  }

  @AllowStaff()
  @Get(':id')
  @Header('Cache-Control', 'no-store')
  @ApiOperation({ summary: 'HR app: one request with what happened to it' })
  @ApiResponse({ status: 200, type: MyLeaveDetailAnswerDto })
  @ApiResponse({ status: 404, description: 'REQUEST_NOT_FOUND: this person has no such request.' })
  one(@CurrentUser() user: RequestUser, @Req() req: Request, @Param('id', new IdPipe()) id: string): Promise<MyLeaveDetailDto> {
    return this.leave.one(user, req.headers, id);
  }

  @AllowStaff()
  @Post(':id/cancel')
  @HttpCode(200)
  @Header('Cache-Control', 'no-store')
  @ApiOperation({ summary: 'HR app: take a request back, or cancel approved leave until the day before it starts' })
  @ApiResponse({ status: 200, type: MyLeaveAnswerDto, description: 'Also when it was cancelled before.' })
  @ApiResponse({ status: 404, description: 'REQUEST_NOT_FOUND: this person has no such request.' })
  @ApiResponse({ status: 409, description: 'ASK_HR: it has started. ALREADY_DECIDED: it was rejected; details says status, by and at.' })
  cancel(@CurrentUser() user: RequestUser, @Req() req: Request, @Param('id', new IdPipe()) id: string): Promise<MyLeaveDto> {
    return this.leave.cancel(user, req.headers, id);
  }
}
