import { Body, Controller, Get, Header, HttpCode, Param, Post, Query, Req } from '@nestjs/common';
import { ApiBearerAuth, ApiBody, ApiOperation, ApiResponse, ApiTags } from '@nestjs/swagger';
import { Throttle } from '@nestjs/throttler';
import type { Request } from 'express';
import { RequiresModule } from '../../common/config/requires-module.decorator';
import { AllowStaff } from '../../common/decorators/allow-staff.decorator';
import { AuthenticatedOnly } from '../../common/decorators/authenticated-only.decorator';
import { CurrentUser } from '../../common/decorators/current-user.decorator';
import type { RequestUser } from '../../common/types/request-user';
import { HR_APP_LIMIT } from '../hr-app/hr-app-limits';
import { IdPipe } from '../hr-leave/leave-fields';
import { NamedFields, type Checked } from '../hr-setup/refusals';
import { MyPermissionService } from './my-permission.service';
import {
  MyPermissionAnswerDto, MyPermissionDetailAnswerDto, MyPermissionPageAnswerDto, PermissionAskDto, PermissionCountAnswerDto, PermissionMonthDto, SendPermissionDto,
  type MyPermissionDetailDto, type MyPermissionDto, type MyPermissionPageDto, type PermissionCountDto,
} from './permission.dto';

const CANNOT = 'NO_SHIFT_THEN, OUTSIDE_SHIFT, OVERLAPS (details.requestId and date), TOO_FAR_BACK (details.firstDay).';

/** The HR app: the permission of the person. */
@ApiTags('hr-me')
@ApiBearerAuth()
@RequiresModule('employees')
@Throttle(HR_APP_LIMIT)
@AuthenticatedOnly("the caller's own permission, by the employee their login is linked to")
@ApiResponse({ status: 400, description: 'details.field names the field that is wrong. Without it: not called from the HR app.' })
@ApiResponse({ status: 401, description: 'PHONE_SIGNED_OUT: this phone was signed out and has no newer sign-in.' })
@ApiResponse({ status: 403, description: 'NOT_AN_EMPLOYEE, PERMISSION_OFF.' })
@Controller('hr/me/permission')
export class MyPermissionController {
  constructor(private readonly permission: MyPermissionService) {}

  @AllowStaff()
  @Get()
  @Header('Cache-Control', 'no-store')
  @ApiOperation({ summary: 'HR app: how many permissions of a month the caller has used, and their requests' })
  @ApiResponse({ status: 200, type: MyPermissionPageAnswerDto })
  list(@CurrentUser() user: RequestUser, @Req() req: Request, @Query(new NamedFields(PermissionMonthDto)) { month }: Checked<PermissionMonthDto>): Promise<MyPermissionPageDto> {
    return this.permission.list(user, req.headers, month);
  }

  @AllowStaff()
  @Post('preview')
  @HttpCode(200)
  @Header('Cache-Control', 'no-store')
  @ApiOperation({ summary: 'HR app: what a permission would take, and who would decide. Nothing is saved' })
  @ApiBody({ type: PermissionAskDto })
  @ApiResponse({ status: 200, type: PermissionCountAnswerDto })
  @ApiResponse({ status: 409, description: CANNOT })
  preview(@CurrentUser() user: RequestUser, @Req() req: Request, @Body(new NamedFields(PermissionAskDto)) body: Checked<PermissionAskDto>): Promise<PermissionCountDto> {
    return this.permission.preview(user, req.headers, body);
  }

  @AllowStaff()
  @Post()
  @Header('Cache-Control', 'no-store')
  @ApiOperation({ summary: 'HR app: ask for permission. A key that was sent before answers with the request it made' })
  @ApiBody({ type: SendPermissionDto })
  @ApiResponse({ status: 201, type: MyPermissionAnswerDto })
  @ApiResponse({ status: 409, description: `KEY_USED (the key with other content), HALF_DAY_NOT_POSSIBLE, ${CANNOT}` })
  ask(@CurrentUser() user: RequestUser, @Req() req: Request, @Body(new NamedFields(SendPermissionDto)) body: Checked<SendPermissionDto>): Promise<MyPermissionDto> {
    return this.permission.ask(user, req.headers, body);
  }

  @AllowStaff()
  @Get(':id')
  @Header('Cache-Control', 'no-store')
  @ApiOperation({ summary: 'HR app: one request with what happened to it' })
  @ApiResponse({ status: 200, type: MyPermissionDetailAnswerDto })
  @ApiResponse({ status: 404, description: 'REQUEST_NOT_FOUND: this person has no such request.' })
  one(@CurrentUser() user: RequestUser, @Req() req: Request, @Param('id', new IdPipe()) id: string): Promise<MyPermissionDetailDto> {
    return this.permission.one(user, req.headers, id);
  }

  @AllowStaff()
  @Post(':id/cancel')
  @HttpCode(200)
  @Header('Cache-Control', 'no-store')
  @ApiOperation({ summary: 'HR app: take a request back, or cancel an approved one until the day before' })
  @ApiResponse({ status: 200, type: MyPermissionAnswerDto, description: 'Also when it was cancelled before.' })
  @ApiResponse({ status: 404, description: 'REQUEST_NOT_FOUND: this person has no such request.' })
  @ApiResponse({ status: 409, description: 'ASK_HR: the day has started. ALREADY_DECIDED: it was rejected; details says status, by and at.' })
  cancel(@CurrentUser() user: RequestUser, @Req() req: Request, @Param('id', new IdPipe()) id: string): Promise<MyPermissionDto> {
    return this.permission.cancel(user, req.headers, id);
  }
}
