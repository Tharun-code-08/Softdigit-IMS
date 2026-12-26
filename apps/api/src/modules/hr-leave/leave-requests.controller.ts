import { Body, Controller, Get, Header, HttpCode, HttpStatus, Param, Post, Query, UseGuards } from '@nestjs/common';
import { ApiBearerAuth, ApiBody, ApiOperation, ApiResponse, ApiTags } from '@nestjs/swagger';
import { HrPages } from '../../common/auth/hr-door.guard';
import { RequiresModule } from '../../common/config/requires-module.decorator';
import { CurrentUser } from '../../common/decorators/current-user.decorator';
import { RequirePermission } from '../../common/decorators/require-permission.decorator';
import type { RequestUser } from '../../common/types/request-user';
import { NamedFields, type Checked } from '../hr-setup/refusals';
import { HrLeaveGuard } from './hr-leave.guard';
import { IdPipe } from './leave-fields';
import { LeaveListsService } from './leave-lists.service';
import {
  AwayQueryDto, CancelLeaveDto, ChangeLeaveDto, LeaveCountAnswerDto, LeaveDetailAnswerDto, LeaveMonthAnswerDto, LeaveMonthQueryDto, LeaveRecordedAnswerDto, LeaveRowsAnswerDto, ListLeaveDto, RecordLeaveDto, TakeOutDaysDto,
  WhoIsAwayAnswerDto, type LeaveCountDto, type LeaveDetailDto, type LeaveRecordedDto, type WhoIsAwayDto,
} from './leave-requests.dto';
import { LeaveRequestsService } from './leave-requests.service';

const WRONG_FIELD = { status: 400, description: 'details.field names the field that is wrong.' };
const CHANGED = 'CHANGED_MEANWHILE: somebody changed it, or its days were counted again. ALREADY_CANCELLED.';

@ApiTags('hr-leave')
@ApiBearerAuth()
@RequiresModule('employees')
@HrPages()
@UseGuards(HrLeaveGuard)
@RequirePermission('employee:write')
@ApiResponse({ status: 403, description: 'NOT_SWITCHED_ON. PEOPLE_READ_ONLY: only the Owner and HR see and change leave. LEAVE_OFF: leave has no first day yet. Or the right is missing.' })
@Controller('hr-leave')
export class LeaveRequestsController {
  constructor(
    private readonly requests: LeaveRequestsService,
    private readonly lists: LeaveListsService,
  ) {}

  @Post('requests')
  @HttpCode(HttpStatus.CREATED)
  @ApiOperation({ summary: 'Records leave for one person or many; it counts at once. With `preview` nothing is saved' })
  @ApiBody({ type: RecordLeaveDto })
  @ApiResponse({ status: 201, type: LeaveRecordedAnswerDto, description: 'One line for each person, with why not where it was not possible' })
  @ApiResponse(WRONG_FIELD)
  @ApiResponse({ status: 409, description: 'TYPE_NOT_OFFERED: the type is in the archive' })
  record(@CurrentUser() user: RequestUser, @Body(new NamedFields(RecordLeaveDto)) body: Checked<RecordLeaveDto>): Promise<LeaveRecordedDto> {
    return this.requests.record(user, body);
  }

  @Get('requests')
  @ApiOperation({ summary: 'The leave of everybody, newest first' })
  @ApiResponse({ status: 200, type: LeaveRowsAnswerDto })
  @ApiResponse(WRONG_FIELD)
  list(@CurrentUser() user: RequestUser, @Query(new NamedFields(ListLeaveDto)) query: Checked<ListLeaveDto>) {
    return this.lists.list(user, query);
  }

  @Get('requests/:id')
  @ApiOperation({ summary: 'One leave with its days, what happened to it, and who else is away' })
  @ApiResponse({ status: 200, type: LeaveDetailAnswerDto })
  @ApiResponse({ status: 404, description: 'NOT_FOUND' })
  one(@CurrentUser() user: RequestUser, @Param('id', new IdPipe()) id: string): Promise<LeaveDetailDto> {
    return this.lists.one(user, id);
  }

  @Post('requests/:id/change')
  @HttpCode(HttpStatus.CREATED)
  @ApiOperation({ summary: 'New dates, also of leave that has started. With `preview` nothing is saved' })
  @ApiBody({ type: ChangeLeaveDto })
  @ApiResponse({ status: 201, type: LeaveCountAnswerDto })
  @ApiResponse(WRONG_FIELD)
  @ApiResponse({ status: 404, description: 'NOT_FOUND' })
  @ApiResponse({ status: 409, description: `${CHANGED} NOT_WORKING_THEN, OVERLAPS, NOTHING_TO_COUNT, NOT_ENOUGH_LEAVE.` })
  change(@CurrentUser() user: RequestUser, @Param('id', new IdPipe()) id: string, @Body(new NamedFields(ChangeLeaveDto)) body: Checked<ChangeLeaveDto>): Promise<LeaveCountDto> {
    return this.requests.change(user, id, body);
  }

  @Post('requests/:id/take-out')
  @HttpCode(HttpStatus.CREATED)
  @ApiOperation({ summary: 'Takes single days out, such as one on which the person came. Without any day left the leave is cancelled' })
  @ApiBody({ type: TakeOutDaysDto })
  @ApiResponse({ status: 201, description: '{ ok: true }' })
  @ApiResponse(WRONG_FIELD)
  @ApiResponse({ status: 404, description: 'NOT_FOUND' })
  @ApiResponse({ status: 409, description: CHANGED })
  takeOut(@CurrentUser() user: RequestUser, @Param('id', new IdPipe()) id: string, @Body(new NamedFields(TakeOutDaysDto)) body: Checked<TakeOutDaysDto>): Promise<{ ok: true }> {
    return this.requests.takeOut(user, id, body);
  }

  @Post('requests/:id/cancel')
  @HttpCode(HttpStatus.CREATED)
  @ApiOperation({ summary: 'Cancels leave, also after it has started' })
  @ApiBody({ type: CancelLeaveDto })
  @ApiResponse({ status: 201, description: '{ ok: true }' })
  @ApiResponse(WRONG_FIELD)
  @ApiResponse({ status: 404, description: 'NOT_FOUND' })
  @ApiResponse({ status: 409, description: `${CHANGED} HAS_CLOSED_DAYS: some of its days can no longer change.` })
  cancel(@CurrentUser() user: RequestUser, @Param('id', new IdPipe()) id: string, @Body(new NamedFields(CancelLeaveDto)) body: Checked<CancelLeaveDto>): Promise<{ ok: true }> {
    return this.requests.cancel(user, id, body);
  }

  @Get('calendar')
  @ApiOperation({ summary: 'A month with leave, days off and holidays, one row for each person who works here on some of it' })
  @ApiResponse({ status: 200, type: LeaveMonthAnswerDto })
  @ApiResponse(WRONG_FIELD)
  calendar(@CurrentUser() user: RequestUser, @Query(new NamedFields(LeaveMonthQueryDto)) query: Checked<LeaveMonthQueryDto>) {
    return this.lists.calendar(user, query);
  }

  @Get('away')
  @Header('Cache-Control', 'no-store')
  @ApiOperation({ summary: 'Who is on leave, on a holiday or off on a day, by name. Never the type of the leave' })
  @ApiResponse({ status: 200, type: WhoIsAwayAnswerDto })
  @ApiResponse(WRONG_FIELD)
  away(@CurrentUser() user: RequestUser, @Query(new NamedFields(AwayQueryDto)) query: Checked<AwayQueryDto>): Promise<WhoIsAwayDto> {
    return this.lists.away(user, query);
  }
}
