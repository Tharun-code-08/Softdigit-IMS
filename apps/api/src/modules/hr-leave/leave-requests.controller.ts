import { Body, Controller, Get, Header, Param, Post, Query, UseGuards } from '@nestjs/common';
import { ApiBearerAuth, ApiBody, ApiOperation, ApiResponse, ApiTags } from '@nestjs/swagger';
import { HrPages } from '../../common/auth/hr-door.guard';
import { RequiresModule } from '../../common/config/requires-module.decorator';
import { CurrentUser } from '../../common/decorators/current-user.decorator';
import { RequirePermission } from '../../common/decorators/require-permission.decorator';
import type { RequestUser } from '../../common/types/request-user';
import { DoneAnswerDto } from '../attendance/attendance.dto';
import { NamedFields, type Checked } from '../hr-setup/refusals';
import { HrLeaveGuard } from './hr-leave.guard';
import { LeaveCalendarService } from './leave-calendar.service';
import { IdPipe } from './leave-fields';
import { LeaveListService } from './leave-list.service';
import {
  AwayAnswerDto, AwayQueryDto, CancelLeaveDto, ChangeLeaveDto, LeaveCountAnswerDto, LeaveDetailAnswerDto, LeaveMonthAnswerDto, LeaveMonthQueryDto, LeaveRowsAnswerDto, ListLeaveDto,
  RecordedLeaveAnswerDto, RecordLeaveDto, TakeOutDto,
} from './leave-requests.dto';
import { LeaveRequestsService } from './leave-requests.service';

const WRONG_FIELD = { status: 400, description: 'details.field names the field that is wrong.' };
const NOT_FOUND = { status: 404, description: 'NOT_FOUND' };
const NOT_NOW = { status: 409, description: 'CHANGED_MEANWHILE: somebody else changed it, or it was counted again. ALREADY_CANCELLED. HAS_CLOSED_DAYS: only the last day can change. Or a code of a line of POST /hr-leave/requests.' };

@ApiTags('hr-leave')
@ApiBearerAuth()
@RequiresModule('employees')
@HrPages()
@UseGuards(HrLeaveGuard)
@RequirePermission('employee:write')
@ApiResponse({ status: 403, description: 'NOT_SWITCHED_ON. PEOPLE_READ_ONLY: only the Owner and HR see and change leave. LEAVE_OFF: leave has no first day yet. OWN_RECORD: the days up to today of the own leave are for the Owner. Or the right is missing.' })
@Controller('hr-leave')
export class LeaveRequestsController {
  constructor(
    private readonly leave: LeaveRequestsService,
    private readonly lists: LeaveListService,
    private readonly calendar: LeaveCalendarService,
  ) {}

  @Post('requests')
  @ApiOperation({ summary: 'Record leave for one or many people, or see what it would take. A line for each: whoever cannot have it says why, and the others get it. The same key again gives the same answer' })
  @ApiBody({ type: RecordLeaveDto })
  @ApiResponse({ status: 201, type: RecordedLeaveAnswerDto, description: 'The codes of a line: OWN_RECORD, NOT_FOUND, KEY_USED, TYPE_NOT_OFFERED, NOT_WORKING_THEN, OVERLAPS, NOTHING_TO_COUNT, NOT_ENOUGH_LEAVE.' })
  @ApiResponse(WRONG_FIELD)
  @ApiResponse({ status: 409, description: 'TYPE_NOT_OFFERED: the type is in the archive.' })
  record(@CurrentUser() user: RequestUser, @Body(new NamedFields(RecordLeaveDto)) dto: Checked<RecordLeaveDto>) {
    return this.leave.record(user, dto);
  }

  @Get('requests')
  @ApiOperation({ summary: 'The leave that is recorded, also what was cancelled' })
  @ApiResponse({ status: 200, type: LeaveRowsAnswerDto })
  @ApiResponse(WRONG_FIELD)
  list(@CurrentUser() user: RequestUser, @Query(new NamedFields(ListLeaveDto)) query: Checked<ListLeaveDto>) {
    return this.lists.list(user, query);
  }

  @Get('requests/:id')
  @ApiOperation({ summary: 'One leave: its days, who did what and when, and who else of the shop is on leave then' })
  @ApiResponse({ status: 200, type: LeaveDetailAnswerDto })
  @ApiResponse(NOT_FOUND)
  one(@CurrentUser() user: RequestUser, @Param('id', new IdPipe()) id: string) {
    return this.lists.one(user, id);
  }

  @Post('requests/:id/change')
  @ApiOperation({ summary: 'Give a leave other dates, or see what they would take' })
  @ApiBody({ type: ChangeLeaveDto })
  @ApiResponse({ status: 201, type: LeaveCountAnswerDto })
  @ApiResponse(WRONG_FIELD)
  @ApiResponse(NOT_FOUND)
  @ApiResponse(NOT_NOW)
  change(@CurrentUser() user: RequestUser, @Param('id', new IdPipe()) id: string, @Body(new NamedFields(ChangeLeaveDto)) dto: Checked<ChangeLeaveDto>) {
    return this.leave.change(user, id, dto);
  }

  @Post('requests/:id/take-out')
  @ApiOperation({ summary: 'Take days out of a leave, because they work then. Without any other day that counts it is cancelled' })
  @ApiBody({ type: TakeOutDto })
  @ApiResponse({ status: 201, type: DoneAnswerDto })
  @ApiResponse(WRONG_FIELD)
  @ApiResponse(NOT_FOUND)
  @ApiResponse(NOT_NOW)
  takeOut(@CurrentUser() user: RequestUser, @Param('id', new IdPipe()) id: string, @Body(new NamedFields(TakeOutDto)) dto: Checked<TakeOutDto>) {
    return this.leave.takeOut(user, id, dto);
  }

  @Post('requests/:id/cancel')
  @ApiOperation({ summary: 'Cancel a leave, also after it has started. Its paid days come back' })
  @ApiBody({ type: CancelLeaveDto })
  @ApiResponse({ status: 201, type: DoneAnswerDto })
  @ApiResponse(WRONG_FIELD)
  @ApiResponse(NOT_FOUND)
  @ApiResponse(NOT_NOW)
  cancel(@CurrentUser() user: RequestUser, @Param('id', new IdPipe()) id: string, @Body(new NamedFields(CancelLeaveDto)) dto: Checked<CancelLeaveDto>) {
    return this.leave.cancel(user, id, dto);
  }

  @Get('calendar')
  @ApiOperation({ summary: 'The leave, holidays and days off of a month, 60 people a page' })
  @ApiResponse({ status: 200, type: LeaveMonthAnswerDto })
  @ApiResponse(WRONG_FIELD)
  month(@CurrentUser() user: RequestUser, @Query(new NamedFields(LeaveMonthQueryDto)) query: Checked<LeaveMonthQueryDto>) {
    return this.calendar.month(user, query);
  }

  @Get('away')
  @Header('Cache-Control', 'no-store')
  @ApiOperation({ summary: 'Who is not there on a day, without the type of the leave: a list to print' })
  @ApiResponse({ status: 200, type: AwayAnswerDto })
  @ApiResponse(WRONG_FIELD)
  away(@CurrentUser() user: RequestUser, @Query(new NamedFields(AwayQueryDto)) query: Checked<AwayQueryDto>) {
    return this.calendar.away(user, query);
  }
}
