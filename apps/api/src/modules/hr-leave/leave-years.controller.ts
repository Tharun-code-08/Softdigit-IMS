import { Body, Controller, Get, Header, HttpCode, HttpStatus, Param, Post, Query, UseGuards } from '@nestjs/common';
import { ApiBearerAuth, ApiBody, ApiOperation, ApiResponse, ApiTags } from '@nestjs/swagger';
import { HrPages } from '../../common/auth/hr-door.guard';
import { RequiresModule } from '../../common/config/requires-module.decorator';
import { CurrentUser } from '../../common/decorators/current-user.decorator';
import { RequirePermission } from '../../common/decorators/require-permission.decorator';
import type { RequestUser } from '../../common/types/request-user';
import { NamedFields, type Checked } from '../hr-setup/refusals';
import { HrLeaveGuard } from './hr-leave.guard';
import { ConfirmLeaveYearDto, LeaveYearAnswerDto, LeaveYearPageAnswerDto, LeaveYearParamDto, LeaveYearsAnswerDto, ListLeaveYearDto, type LeaveYearDto, type LeaveYearPageDto, type LeaveYearsDto } from './leave-years.dto';
import { LeaveYearsService } from './leave-years.service';

@ApiTags('hr-leave')
@ApiBearerAuth()
@RequiresModule('employees')
@HrPages()
@UseGuards(HrLeaveGuard)
@RequirePermission('employee:write')
@ApiResponse({ status: 403, description: 'NOT_SWITCHED_ON. PEOPLE_READ_ONLY: only the Owner and HR see and change leave. LEAVE_OFF: leave has no first day yet. Or the right is missing.' })
@Controller('hr-leave/years')
export class LeaveYearsController {
  constructor(private readonly years: LeaveYearsService) {}

  @Get()
  @ApiOperation({ summary: 'Every leave year that is over: confirmed or not, and why it cannot be confirmed yet' })
  @ApiResponse({ status: 200, type: LeaveYearsAnswerDto })
  list(@CurrentUser() user: RequestUser): Promise<LeaveYearsDto> {
    return this.years.list(user);
  }

  @Get(':year')
  @Header('Cache-Control', 'no-store')
  @ApiOperation({ summary: 'What everybody had left when the year ended: what comes over into the next one, and what lapses' })
  @ApiResponse({ status: 200, type: LeaveYearPageAnswerDto })
  @ApiResponse({ status: 404, description: 'NOT_FOUND' })
  ofYear(@CurrentUser() user: RequestUser, @Param(new NamedFields(LeaveYearParamDto)) { year }: Checked<LeaveYearParamDto>, @Query(new NamedFields(ListLeaveYearDto)) query: Checked<ListLeaveYearDto>): Promise<LeaveYearPageDto> {
    return this.years.ofYear(user, year, query);
  }

  @Post(':year/confirm')
  @HttpCode(HttpStatus.CREATED)
  @ApiOperation({ summary: 'Writes it down for everybody. After a change in the old year only what is different' })
  @ApiBody({ type: ConfirmLeaveYearDto })
  @ApiResponse({ status: 201, type: LeaveYearAnswerDto })
  @ApiResponse({ status: 400, description: 'details.field names the field that is wrong.' })
  @ApiResponse({ status: 403, description: 'OWN_RECORD: only the Owner changes their own.' })
  @ApiResponse({ status: 409, description: 'CHANGED_MEANWHILE, MONTH_OPEN, EARLIER_YEAR, ALREADY_CONFIRMED. NOT_POSSIBLE: details has least and most. NOT_IN_THE_YEAR.' })
  confirm(@CurrentUser() user: RequestUser, @Param(new NamedFields(LeaveYearParamDto)) { year }: Checked<LeaveYearParamDto>, @Body(new NamedFields(ConfirmLeaveYearDto)) body: Checked<ConfirmLeaveYearDto>): Promise<LeaveYearDto> {
    return this.years.confirm(user, year, body);
  }
}
