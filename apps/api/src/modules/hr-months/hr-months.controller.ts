import { Body, Controller, Get, Header, HttpCode, HttpStatus, Param, Post, Query, UseGuards } from '@nestjs/common';
import { ApiBearerAuth, ApiBody, ApiOperation, ApiResponse, ApiTags } from '@nestjs/swagger';
import { HrPages } from '../../common/auth/hr-door.guard';
import { RequiresModule } from '../../common/config/requires-module.decorator';
import { CurrentUser } from '../../common/decorators/current-user.decorator';
import { RequirePermission } from '../../common/decorators/require-permission.decorator';
import type { RequestUser } from '../../common/types/request-user';
import { HrExtraGuard } from '../attendance/extra.guard';
import { IdPipe } from '../hr-leave/leave-fields';
import { NamedFields, type Checked } from '../hr-setup/refusals';
import {
  ChangePaidDayDto, ClosedPeopleAnswerDto, ClosedPeopleQueryDto, KeepLockedDayDto, ListOpenDto, LockMonthDto, LockPersonDto, MonthAnswerDto, MonthParamDto, MonthsAnswerDto, OpenLinesAnswerDto, ReopenMonthDto, TakeBackPaidDayDto,
  type ClosedPersonDto, type MonthDto, type OpenLinesDto,
} from './hr-months.dto';
import { HrMonthsService } from './hr-months.service';
import { LockedDaysService } from './locked-days.service';

const WRONG_FIELD = { status: 400, description: 'details.field names the field that is wrong.' };
const WHY_NOT = 'NO_FIRST_MONTH, BEFORE_FIRST_MONTH, TOO_EARLY, EARLIER_MONTH, ALREADY_LOCKED.';

@ApiTags('hr-months')
@ApiBearerAuth()
@RequiresModule('employees')
@HrPages()
@UseGuards(HrExtraGuard)
@RequirePermission('employee:write')
@ApiResponse({ status: 403, description: 'NOT_SWITCHED_ON. PEOPLE_READ_ONLY: only the Owner and HR close a month. Or the right is missing.' })
@Controller('hr-months')
export class HrMonthsController {
  constructor(
    private readonly months: HrMonthsService,
    private readonly days: LockedDaysService,
  ) {}

  @Get()
  @ApiOperation({ summary: 'Every month from the first one that is closed here: open, closed or paid, and why it cannot be closed or opened again' })
  @ApiResponse({ status: 200, type: MonthsAnswerDto })
  list(@CurrentUser() user: RequestUser): Promise<MonthDto[]> {
    return this.months.list(user);
  }

  @Get(':month/open')
  @ApiOperation({ summary: 'What has to be settled before the month can be closed' })
  @ApiResponse({ status: 200, type: OpenLinesAnswerDto })
  @ApiResponse(WRONG_FIELD)
  open(@CurrentUser() user: RequestUser, @Param(new NamedFields(MonthParamDto)) { month }: Checked<MonthParamDto>, @Query(new NamedFields(ListOpenDto)) query: Checked<ListOpenDto>): Promise<OpenLinesDto> {
    return this.months.whatIsOpen(user, month, query);
  }

  @Get(':month/people')
  @Header('Cache-Control', 'no-store')
  @ApiOperation({ summary: 'The sums and the leave of everybody whose days of the month are closed' })
  @ApiResponse({ status: 200, type: ClosedPeopleAnswerDto })
  @ApiResponse(WRONG_FIELD)
  people(@CurrentUser() user: RequestUser, @Param(new NamedFields(MonthParamDto)) { month }: Checked<MonthParamDto>, @Query(new NamedFields(ClosedPeopleQueryDto)) query: Checked<ClosedPeopleQueryDto>): Promise<ClosedPersonDto[]> {
    return this.days.people(user, month, query);
  }

  @Post(':month/lock')
  @HttpCode(HttpStatus.CREATED)
  @ApiOperation({ summary: 'Closes a month for everybody. From then on nothing about its days changes' })
  @ApiBody({ type: LockMonthDto })
  @ApiResponse({ status: 201, type: MonthAnswerDto })
  @ApiResponse({ status: 409, description: `MONTH_NOT_READY (details.counts), ${WHY_NOT}` })
  lock(@CurrentUser() user: RequestUser, @Param(new NamedFields(MonthParamDto)) { month }: Checked<MonthParamDto>, @Body(new NamedFields(LockMonthDto)) body: Checked<LockMonthDto>): Promise<MonthDto> {
    return this.months.lock(user, month, body);
  }

  @Post(':month/reopen')
  @HttpCode(HttpStatus.CREATED)
  @ApiOperation({ summary: 'Opens the newest closed month again, while it is not paid' })
  @ApiBody({ type: ReopenMonthDto })
  @ApiResponse({ status: 201, type: MonthAnswerDto })
  @ApiResponse({ status: 409, description: 'CHANGED_MEANWHILE, NOT_LOCKED, LATER_MONTH, RUN_NOT_DRAFT, MONTH_PAID.' })
  reopen(@CurrentUser() user: RequestUser, @Param(new NamedFields(MonthParamDto)) { month }: Checked<MonthParamDto>, @Body(new NamedFields(ReopenMonthDto)) body: Checked<ReopenMonthDto>): Promise<MonthDto> {
    return this.months.reopen(user, month, body);
  }

  @Post('people/:employeeId/lock')
  @HttpCode(HttpStatus.CREATED)
  @ApiOperation({ summary: 'Closes the days of one person up to their last working day, or those of somebody who was added late' })
  @ApiBody({ type: LockPersonDto })
  @ApiResponse({ status: 201, description: '{ months: ["2027-01"] }' })
  @ApiResponse({ status: 409, description: 'MONTH_NOT_READY (details.counts), NO_FIRST_MONTH, NO_LAST_DAY, TOO_EARLY, NO_OPEN_DAYS.' })
  lockPerson(@CurrentUser() user: RequestUser, @Param('employeeId', new IdPipe()) id: string, @Body(new NamedFields(LockPersonDto)) body: Checked<LockPersonDto>): Promise<{ months: string[] }> {
    return this.months.lockPerson(user, id, body);
  }

  @Post('people/:employeeId/reopen')
  @HttpCode(HttpStatus.CREATED)
  @ApiOperation({ summary: 'Opens again what was closed for one person alone, while it is not paid' })
  @ApiBody({ type: ReopenMonthDto })
  @ApiResponse({ status: 201, description: '{ ok: true }' })
  @ApiResponse({ status: 409, description: 'NOT_LOCKED, MONTH_PAID.' })
  reopenPerson(@CurrentUser() user: RequestUser, @Param('employeeId', new IdPipe()) id: string, @Body(new NamedFields(ReopenMonthDto)) body: Checked<ReopenMonthDto>): Promise<{ ok: true }> {
    return this.months.reopenPerson(user, id, body);
  }

  @Post('days/keep')
  @HttpCode(HttpStatus.CREATED)
  @ApiOperation({ summary: 'Keeps the copy of a closed day although something came or changed since' })
  @ApiBody({ type: KeepLockedDayDto })
  @ApiResponse({ status: 201, description: '{ ok: true }' })
  @ApiResponse({ status: 409, description: 'NOTHING_CHANGED.' })
  keep(@CurrentUser() user: RequestUser, @Body(new NamedFields(KeepLockedDayDto)) body: Checked<KeepLockedDayDto>): Promise<{ ok: true }> {
    return this.days.keep(user, body);
  }

  @Post('paid-days')
  @HttpCode(HttpStatus.CREATED)
  @ApiOperation({ summary: 'Changes the halves of a day whose month is paid. With `preview` nothing is saved. The copy stays. Where the pay reads the closed days a later run settles the difference, and where the days are typed HR puts them right' })
  @ApiBody({ type: ChangePaidDayDto })
  @ApiResponse({ status: 201, description: '{ before, after }: the day for the pay' })
  @ApiResponse(WRONG_FIELD)
  @ApiResponse({ status: 409, description: 'MONTH_NOT_PAID, TOO_LONG_AGO, NOT_A_WORKING_DAY, NOTHING_CHANGED.' })
  changePaid(@CurrentUser() user: RequestUser, @Body(new NamedFields(ChangePaidDayDto)) body: Checked<ChangePaidDayDto>) {
    return this.days.changePaid(user, body);
  }

  @Post('paid-days/:id/take-back')
  @HttpCode(HttpStatus.CREATED)
  @ApiOperation({ summary: 'Takes such a change back' })
  @ApiBody({ type: TakeBackPaidDayDto })
  @ApiResponse({ status: 201, description: '{ ok: true }' })
  @ApiResponse({ status: 404, description: 'NOT_FOUND' })
  takeBackPaid(@CurrentUser() user: RequestUser, @Param('id', new IdPipe()) id: string, @Body(new NamedFields(TakeBackPaidDayDto)) body: Checked<TakeBackPaidDayDto>): Promise<{ ok: true }> {
    return this.days.takeBackPaid(user, id, body);
  }
}
