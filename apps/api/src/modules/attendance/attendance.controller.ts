import { Body, Controller, Delete, Get, Header, HttpCode, Param, ParseUUIDPipe, Post, Query, UseGuards } from '@nestjs/common';
import { ApiBearerAuth, ApiBody, ApiOperation, ApiParam, ApiQuery, ApiResponse, ApiTags } from '@nestjs/swagger';
import { HrPages } from '../../common/auth/hr-door.guard';
import { RequiresModule } from '../../common/config/requires-module.decorator';
import { CurrentUser } from '../../common/decorators/current-user.decorator';
import { RequirePermission } from '../../common/decorators/require-permission.decorator';
import type { RequestUser } from '../../common/types/request-user';
import { HrAttendanceGuard } from '../hr-setup/hr-attendance.guard';
import { NamedFields, type Checked } from '../hr-setup/refusals';
import { AttendanceChangesService, type Results } from './attendance-changes.service';
import {
  AttendanceAnswerDto, AttendanceMonthAnswerDto, ConfirmEndsDto, CorrectDaysDto, DecidePunchesDto, DoneAnswerDto, ExportedDto, KeepDayDto, KeepDto, ListAttendanceDto, ListAttendanceMonthDto,
  OpenedPunchAnswerDto, PersonDayAnswerDto, PersonDayParamsDto, ResultsAnswerDto, type OpenedPunchDto,
} from './attendance.dto';
import { AttendanceService, type PersonDay } from './attendance.service';
import { OpenPunchService } from './open-punch.service';
import type { PlacedRow } from './today';

const WRONG_BODY = { status: 400, description: 'details.field names the field that is wrong. Nothing was saved. What is wrong with one day stands in its line of the answer.' };

@ApiTags('attendance')
@ApiBearerAuth()
@RequiresModule('employees')
@HrPages()
@UseGuards(HrAttendanceGuard)
@RequirePermission('employee:write')
@ApiResponse({ status: 403, description: 'Attendance is not switched on for the company, or the right is missing. With an HR role also: only the Owner and HR see and change this, and only the Owner changes their own.' })
@Controller('attendance')
export class AttendanceController {
  constructor(
    private readonly attendance: AttendanceService,
    private readonly changes: AttendanceChangesService,
    private readonly punches: OpenPunchService,
  ) {}

  @Get()
  @ApiOperation({ summary: 'The day of everybody who works here on it, by name, all at once' })
  @ApiQuery({ type: ListAttendanceDto })
  @ApiResponse({ status: 200, type: AttendanceAnswerDto })
  @ApiResponse({ status: 400, description: 'details.field names the field that is wrong.' })
  ofDay(@CurrentUser() user: RequestUser, @Query(new NamedFields(ListAttendanceDto)) query: Checked<ListAttendanceDto>): Promise<PlacedRow[]> {
    return this.attendance.ofDay(user, query);
  }

  @Get('month')
  @ApiOperation({ summary: 'Each day of a month for everybody who works here on at least one of them, by name, in pages' })
  @ApiQuery({ type: ListAttendanceMonthDto })
  @ApiResponse({ status: 200, type: AttendanceMonthAnswerDto })
  @ApiResponse({ status: 400, description: 'details.field names the field that is wrong.' })
  ofMonth(@CurrentUser() user: RequestUser, @Query(new NamedFields(ListAttendanceMonthDto)) query: Checked<ListAttendanceMonthDto>) {
    return this.attendance.ofMonth(user, query);
  }

  @Get('people/:employeeId/:date')
  @ApiOperation({ summary: 'One day of one person, and what the caller may do about it' })
  @ApiParam({ name: 'employeeId', type: String, format: 'uuid' })
  @ApiParam({ name: 'date', type: String, format: 'date', example: '2026-12-24' })
  @ApiResponse({ status: 200, type: PersonDayAnswerDto })
  @ApiResponse({ status: 404, description: 'No such employee in the company.' })
  ofPerson(@CurrentUser() user: RequestUser, @Param(new NamedFields(PersonDayParamsDto)) { employeeId, date }: Checked<PersonDayParamsDto>): Promise<PersonDay> {
    return this.attendance.ofPerson(user, employeeId, date);
  }

  @Post('people/:employeeId/:date/keep')
  @ApiOperation({ summary: 'Leave a day as it is: nobody worked on a holiday although there was a shift, or somebody worked on leave and the leave stays. Until something about the day changes' })
  @ApiParam({ name: 'employeeId', type: String, format: 'uuid' })
  @ApiParam({ name: 'date', type: String, format: 'date', example: '2026-12-24' })
  @ApiBody({ type: KeepDayDto })
  @ApiResponse({ status: 201, type: DoneAnswerDto })
  @ApiResponse({ status: 400, description: 'details.field names the field that is wrong.' })
  @ApiResponse({ status: 404, description: 'No such employee in the company.' })
  @ApiResponse({ status: 409, description: 'The day is too old or still to come, another one than HR saw, or there is nothing to keep on it.' })
  keepDay(@CurrentUser() user: RequestUser, @Param(new NamedFields(PersonDayParamsDto)) day: Checked<PersonDayParamsDto>, @Body(new NamedFields(KeepDayDto)) dto: Checked<KeepDayDto>): Promise<{ ok: true }> {
    return this.changes.keepDay(user, day, dto);
  }

  @Post('punches/decide')
  @ApiOperation({ summary: 'Accept or reject check-ins, with an answer for each' })
  @ApiBody({ type: DecidePunchesDto })
  @ApiResponse({ status: 201, type: ResultsAnswerDto })
  @ApiResponse(WRONG_BODY)
  decide(@CurrentUser() user: RequestUser, @Body(new NamedFields(DecidePunchesDto)) dto: Checked<DecidePunchesDto>): Promise<Results> {
    return this.changes.decide(user, dto);
  }

  @RequirePermission('employee:write', 'attendance:private')
  @Post('punches/:id/open')
  @HttpCode(200)
  @Header('Cache-Control', 'no-store')
  @ApiOperation({ summary: 'The photo and the map point of a check-in. Each time is written to the audit log' })
  @ApiResponse({ status: 200, type: OpenedPunchAnswerDto })
  @ApiResponse({ status: 404, description: 'No such check-in in the company.' })
  @ApiResponse({ status: 503, description: 'PHOTO_NOT_OPENED: there is a photo, and it cannot be read now.' })
  open(@CurrentUser() user: RequestUser, @Param('id', new ParseUUIDPipe()) id: string): Promise<OpenedPunchDto> {
    return this.punches.open(user, id);
  }

  @Post('ends/confirm')
  @ApiOperation({ summary: 'Confirm the automatic end of days on which nobody checked out, with an answer for each' })
  @ApiBody({ type: ConfirmEndsDto })
  @ApiResponse({ status: 201, type: ResultsAnswerDto })
  @ApiResponse(WRONG_BODY)
  confirm(@CurrentUser() user: RequestUser, @Body(new NamedFields(ConfirmEndsDto)) dto: Checked<ConfirmEndsDto>): Promise<Results> {
    return this.changes.confirm(user, dto);
  }

  @Post('corrections')
  @ApiOperation({ summary: 'Type times or set a result for days, with an answer for each; with preview nothing is saved' })
  @ApiBody({ type: CorrectDaysDto })
  @ApiResponse({ status: 201, type: ResultsAnswerDto })
  @ApiResponse(WRONG_BODY)
  correct(@CurrentUser() user: RequestUser, @Body(new NamedFields(CorrectDaysDto)) dto: Checked<CorrectDaysDto>): Promise<Results> {
    return this.changes.correct(user, dto);
  }

  @Delete('corrections/:id')
  @ApiOperation({ summary: 'Undo a correction: the one before it counts again' })
  @ApiResponse({ status: 200, type: DoneAnswerDto })
  @ApiResponse({ status: 404, description: 'No such correction in the company.' })
  @ApiResponse({ status: 409, description: 'It does not count any more, or the day is too old.' })
  undo(@CurrentUser() user: RequestUser, @Param('id', new ParseUUIDPipe()) id: string): Promise<{ ok: true }> {
    return this.changes.undo(user, id);
  }

  @Post('corrections/:id/keep')
  @ApiOperation({ summary: 'Keep a correction although something came in or the day changed after it' })
  @ApiBody({ type: KeepDto, required: false })
  @ApiResponse({ status: 201, type: DoneAnswerDto })
  @ApiResponse({ status: 404, description: 'No such correction in the company.' })
  @ApiResponse({ status: 409, description: 'It does not count any more, does not fit the day as it is now, nothing has changed, or the day is another one than HR saw.' })
  keep(@CurrentUser() user: RequestUser, @Param('id', new ParseUUIDPipe()) id: string, @Body(new NamedFields(KeepDto)) dto: Checked<KeepDto>): Promise<{ ok: true }> {
    return this.changes.keep(user, id, dto);
  }

  @Post('exported')
  @ApiOperation({ summary: 'Writes to the audit log that a list is exported, before the page makes the file' })
  @ApiBody({ type: ExportedDto })
  @ApiResponse({ status: 201, type: DoneAnswerDto })
  @ApiResponse({ status: 400, description: 'details.field names the field that is wrong.' })
  exported(@CurrentUser() user: RequestUser, @Body(new NamedFields(ExportedDto)) dto: Checked<ExportedDto>): Promise<{ ok: true }> {
    return this.attendance.exported(user, dto);
  }
}
