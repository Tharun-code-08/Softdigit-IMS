import { Body, Controller, Delete, Get, Param, ParseUUIDPipe, Post, Query, UseGuards } from '@nestjs/common';
import { ApiBearerAuth, ApiBody, ApiOperation, ApiQuery, ApiResponse, ApiTags } from '@nestjs/swagger';
import { HrPages } from '../../common/auth/hr-door.guard';
import { RequiresModule } from '../../common/config/requires-module.decorator';
import { CurrentUser } from '../../common/decorators/current-user.decorator';
import { RequirePermission } from '../../common/decorators/require-permission.decorator';
import type { RequestUser } from '../../common/types/request-user';
import { HrAttendanceGuard } from './hr-attendance.guard';
import { NamedFields, type Checked } from './refusals';
import { ChangeRosterDaysDto, GiveUsualShiftDto, ListRosterDto, RosterAnswerDto, RosterSavedAnswerDto, UsualShiftTakenBackAnswerDto, type RosterSavedDto } from './roster.dto';
import { RosterService } from './roster.service';

@ApiTags('roster')
@ApiBearerAuth()
@RequiresModule('employees')
@HrPages()
@UseGuards(HrAttendanceGuard)
@ApiResponse({ status: 403, description: 'Attendance is not switched on for the company, or the right is missing. PEOPLE_READ_ONLY: with an HR role in the company only the Owner and HR change something. OWN_RECORD: the own days up to today are for the Owner, details.field is employeeIds.' })
@Controller('roster')
export class RosterController {
  constructor(private readonly roster: RosterService) {}

  @RequirePermission('employee:read')
  @Get()
  @ApiOperation({ summary: 'What each day is for everybody who works here on at least one of the days, by name' })
  @ApiQuery({ type: ListRosterDto })
  @ApiResponse({ status: 200, type: RosterAnswerDto })
  @ApiResponse({ status: 400, description: 'details.field names the field that is wrong.' })
  list(@CurrentUser() user: RequestUser, @Query(new NamedFields(ListRosterDto)) query: Checked<ListRosterDto>) {
    return this.roster.list(user, query);
  }

  @RequirePermission('employee:write')
  @Post('usual')
  @ApiOperation({ summary: 'Give people a usual shift and weekly days off from a day on, until the next line; a past day needs a reason' })
  @ApiBody({ type: GiveUsualShiftDto })
  @ApiResponse({ status: 201, type: RosterSavedAnswerDto })
  @ApiResponse({ status: 400, description: 'details.field names the field that is wrong. Nothing was saved.' })
  @ApiResponse({ status: 409, description: 'The shift is in the archive.' })
  giveUsual(@CurrentUser() user: RequestUser, @Body(new NamedFields(GiveUsualShiftDto)) dto: Checked<GiveUsualShiftDto>): Promise<RosterSavedDto> {
    return this.roster.giveUsual(user, dto);
  }

  @RequirePermission('employee:write')
  @Delete('usual/:id')
  @ApiOperation({ summary: 'Take back a usual shift that has not started' })
  @ApiResponse({ status: 200, type: UsualShiftTakenBackAnswerDto })
  @ApiResponse({ status: 404, description: 'No such usual shift in the company.' })
  @ApiResponse({ status: 409, description: 'This usual shift has started.' })
  takeBack(@CurrentUser() user: RequestUser, @Param('id', new ParseUUIDPipe()) id: string): Promise<{ ok: true }> {
    return this.roster.takeBack(user, id);
  }

  @RequirePermission('employee:write')
  @Post('days')
  @ApiOperation({ summary: 'Give people another shift or a day off on some days, or put the usual shift back; past days need a reason' })
  @ApiBody({ type: ChangeRosterDaysDto })
  @ApiResponse({ status: 201, type: RosterSavedAnswerDto })
  @ApiResponse({ status: 400, description: 'details.field names the field that is wrong. Nothing was saved.' })
  @ApiResponse({ status: 409, description: 'The shift is in the archive.' })
  changeDays(@CurrentUser() user: RequestUser, @Body(new NamedFields(ChangeRosterDaysDto)) dto: Checked<ChangeRosterDaysDto>): Promise<RosterSavedDto> {
    return this.roster.changeDays(user, dto);
  }
}
