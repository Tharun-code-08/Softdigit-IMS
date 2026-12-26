import { Body, Controller, Delete, Get, Param, ParseUUIDPipe, Post, Query, UseGuards } from '@nestjs/common';
import { ApiBearerAuth, ApiBody, ApiOperation, ApiQuery, ApiResponse, ApiTags } from '@nestjs/swagger';
import { HrPages } from '../../common/auth/hr-door.guard';
import { RequiresModule } from '../../common/config/requires-module.decorator';
import { CurrentUser } from '../../common/decorators/current-user.decorator';
import { RequirePermission } from '../../common/decorators/require-permission.decorator';
import type { RequestUser } from '../../common/types/request-user';
import { HrAttendanceGuard } from '../hr-setup/hr-attendance.guard';
import { NamedFields, type Checked } from '../hr-setup/refusals';
import { DoneAnswerDto } from './attendance.dto';
import { ExtraChangesService } from './extra-changes.service';
import { ConfirmExtraDto, ExtraAnswerDto, ExtraResultsAnswerDto, ListExtraDto, SetHolidayWorkDto, TakeBackDto, type ExtraResultsDto } from './extra.dto';
import { HrExtraGuard } from './extra.guard';
import { ExtraService, type ExtraPage } from './extra.service';

const WRONG_BODY = { status: 400, description: 'details.field names the value that is wrong, or "items" when the values of a line do not fit together. Nothing was saved. What is wrong with one day stands in its line of the answer.' };

/** The extra time that was worked and how much of it HR confirms, and what somebody gets for work on a paid holiday. */
@ApiTags('hr-extra')
@ApiBearerAuth()
@RequiresModule('employees')
@HrPages()
@UseGuards(HrAttendanceGuard, HrExtraGuard)
@RequirePermission('employee:write')
@ApiResponse({ status: 403, description: 'NOT_SWITCHED_ON, attendance is not switched on, or the right is missing. PEOPLE_READ_ONLY: with an HR role in the company only the Owner and HR see and change this.' })
@Controller('hr-extra')
export class ExtraController {
  constructor(
    private readonly extra: ExtraService,
    private readonly changes: ExtraChangesService,
  ) {}

  @Get()
  @ApiOperation({ summary: 'All extra time and all work on holidays of a month, settled or not, by day and name, in pages' })
  @ApiQuery({ type: ListExtraDto })
  @ApiResponse({ status: 200, type: ExtraAnswerDto })
  @ApiResponse({ status: 400, description: 'details.field names the field that is wrong.' })
  list(@CurrentUser() user: RequestUser, @Query(new NamedFields(ListExtraDto)) query: Checked<ListExtraDto>): Promise<ExtraPage> {
    return this.extra.list(user, query);
  }

  @Post('confirm')
  @ApiOperation({ summary: 'Confirm extra time, all of it or less, with an answer for each. Nobody confirms their own, except the Owner' })
  @ApiBody({ type: ConfirmExtraDto })
  @ApiResponse({ status: 201, type: ExtraResultsAnswerDto })
  @ApiResponse(WRONG_BODY)
  confirm(@CurrentUser() user: RequestUser, @Body(new NamedFields(ConfirmExtraDto)) dto: Checked<ConfirmExtraDto>): Promise<ExtraResultsDto> {
    return this.changes.confirm(user, dto);
  }

  @Post('holiday-work')
  @ApiOperation({ summary: 'Enter what people chose for work on a paid holiday, with an answer for each. Another day off is a day off in the roster from then on' })
  @ApiBody({ type: SetHolidayWorkDto })
  @ApiResponse({ status: 201, type: ExtraResultsAnswerDto })
  @ApiResponse(WRONG_BODY)
  choose(@CurrentUser() user: RequestUser, @Body(new NamedFields(SetHolidayWorkDto)) dto: Checked<SetHolidayWorkDto>): Promise<ExtraResultsDto> {
    return this.changes.choose(user, dto);
  }

  @Delete('holiday-work/:id')
  @ApiOperation({ summary: 'Take a choice back. The other day gets the shift it had before, unless the day off is kept' })
  @ApiQuery({ type: TakeBackDto })
  @ApiResponse({ status: 200, type: DoneAnswerDto })
  @ApiResponse({ status: 403, description: 'OWN_RECORD: only the Owner changes their own.' })
  @ApiResponse({ status: 404, description: 'No such choice in the company, or it was taken back already.' })
  @ApiResponse({ status: 409, description: 'The day is too old. When only the other day is, the choice can be taken back with keepDayOff.' })
  takeBack(@CurrentUser() user: RequestUser, @Param('id', new ParseUUIDPipe()) id: string, @Query(new NamedFields(TakeBackDto)) { keepDayOff }: Checked<TakeBackDto>): Promise<{ ok: true }> {
    return this.changes.takeBack(user, id, keepDayOff === 'true');
  }
}
