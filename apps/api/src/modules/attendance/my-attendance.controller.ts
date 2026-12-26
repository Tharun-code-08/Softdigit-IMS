import { Controller, Get, Header, Query, Req } from '@nestjs/common';
import { ApiBearerAuth, ApiOperation, ApiQuery, ApiResponse, ApiTags } from '@nestjs/swagger';
import { Throttle } from '@nestjs/throttler';
import type { Request } from 'express';
import { RequiresModule } from '../../common/config/requires-module.decorator';
import { AllowAfterLastDay } from '../../common/decorators/after-last-day.decorator';
import { AllowStaff } from '../../common/decorators/allow-staff.decorator';
import { AuthenticatedOnly } from '../../common/decorators/authenticated-only.decorator';
import { CurrentUser } from '../../common/decorators/current-user.decorator';
import type { RequestUser } from '../../common/types/request-user';
import { HR_APP_LIMIT } from '../hr-app/hr-app-limits';
import { NamedFields, type Checked } from '../hr-setup/refusals';
import { ListMyDaysDto, MyAttendanceAnswerDto, MyDaysAnswerDto, type MyAttendanceDto } from './my-attendance.dto';
import { MyAttendanceService } from './my-attendance.service';
import type { AttendanceDayDto } from './punches.dto';

/** What the HR app shows a person about their own attendance. */
@ApiTags('hr-me')
@ApiBearerAuth()
@RequiresModule('employees')
@Throttle(HR_APP_LIMIT)
@AuthenticatedOnly("the caller's own days, by the employee their login is linked to")
@ApiResponse({ status: 401, description: 'PHONE_SIGNED_OUT: this phone was signed out and has no newer sign-in.' })
@ApiResponse({ status: 403, description: 'NOT_AN_EMPLOYEE, ATTENDANCE_OFF.' })
@Controller('hr/me')
export class MyAttendanceController {
  constructor(private readonly attendance: MyAttendanceService) {}

  // The night shift of the last day ends on the morning after it.
  @AllowStaff()
  @AllowAfterLastDay('SEND')
  @Get('attendance')
  @Header('Cache-Control', 'no-store')
  @ApiOperation({ summary: 'HR app: how and where the person checks in today, and their days from yesterday to 7 days ahead' })
  @ApiResponse({ status: 200, type: MyAttendanceAnswerDto })
  @ApiResponse({ status: 400, description: 'Not called from the HR app.' })
  now(@CurrentUser() user: RequestUser, @Req() req: Request): Promise<MyAttendanceDto> {
    return this.attendance.now(user, req.headers);
  }

  @AllowStaff()
  @Get('days')
  @Header('Cache-Control', 'no-store')
  @ApiOperation({ summary: "HR app: the person's own days with their check-ins" })
  @ApiQuery({ type: ListMyDaysDto })
  @ApiResponse({ status: 200, type: MyDaysAnswerDto })
  @ApiResponse({ status: 400, description: 'details.field names the field that is wrong. Without it: not called from the HR app.' })
  ofDays(@CurrentUser() user: RequestUser, @Req() req: Request, @Query(new NamedFields(ListMyDaysDto)) query: Checked<ListMyDaysDto>): Promise<AttendanceDayDto[]> {
    return this.attendance.days(user, req.headers, query);
  }
}
