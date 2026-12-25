import { Body, Controller, Get, Param, Post, Query, UseGuards } from '@nestjs/common';
import { ApiBearerAuth, ApiBody, ApiOperation, ApiResponse, ApiTags } from '@nestjs/swagger';
import { HrPages } from '../../common/auth/hr-door.guard';
import { RequiresModule } from '../../common/config/requires-module.decorator';
import { CurrentUser } from '../../common/decorators/current-user.decorator';
import { RequirePermission } from '../../common/decorators/require-permission.decorator';
import type { RequestUser } from '../../common/types/request-user';
import { NamedFields, type Checked } from '../hr-setup/refusals';
import { HrLeaveGuard } from './hr-leave.guard';
import { BalancesAnswerDto, LeaveDaysDto, ListBalancesDto, PersonLeaveAnswerDto, PersonLeaveQueryDto, type PersonLeaveDto } from './leave-balances.dto';
import { LeaveBalancesService } from './leave-balances.service';
import { IdPipe } from './leave-fields';

@ApiTags('hr-leave')
@ApiBearerAuth()
@RequiresModule('employees')
@HrPages()
@UseGuards(HrLeaveGuard)
@RequirePermission('employee:write')
@ApiResponse({ status: 403, description: 'NOT_SWITCHED_ON. PEOPLE_READ_ONLY: only the Owner and HR see and change leave. LEAVE_OFF: leave has no first day yet. Or the right is missing.' })
@Controller('hr-leave/balances')
export class LeaveBalancesController {
  constructor(private readonly balances: LeaveBalancesService) {}

  @Get()
  @ApiOperation({ summary: 'What everybody who works here today or later has left, by name' })
  @ApiResponse({ status: 200, type: BalancesAnswerDto })
  @ApiResponse({ status: 400, description: 'details.field names the field that is wrong.' })
  list(@CurrentUser() user: RequestUser, @Query(new NamedFields(ListBalancesDto)) query: Checked<ListBalancesDto>) {
    return this.balances.list(user, query);
  }

  @Get(':employeeId')
  @ApiOperation({ summary: 'The same of one person, with every line of a leave year; also of somebody who has left, as of their last day' })
  @ApiResponse({ status: 200, type: PersonLeaveAnswerDto })
  @ApiResponse({ status: 400, description: 'details.field is year: it is none of `years`.' })
  @ApiResponse({ status: 404, description: 'NOT_FOUND' })
  ofPerson(
    @CurrentUser() user: RequestUser, @Param('employeeId', new IdPipe()) employeeId: string,
    @Query(new NamedFields(PersonLeaveQueryDto)) { year }: Checked<PersonLeaveQueryDto>,
  ): Promise<PersonLeaveDto> {
    return this.balances.ofPerson(user, employeeId, year);
  }

  @Post(':employeeId/lines')
  @ApiOperation({ summary: 'Add days or take them away by hand. The same key again gives the same answer. The answer has the leave year of the day' })
  @ApiBody({ type: LeaveDaysDto })
  @ApiResponse({ status: 201, type: PersonLeaveAnswerDto })
  @ApiResponse({ status: 400, description: 'details.field names the field that is wrong. TYPE_NOT_POSSIBLE: not a type with a balance that is for this person on that day.' })
  @ApiResponse({ status: 403, description: 'OWN_RECORD: only the Owner changes their own.' })
  @ApiResponse({ status: 404, description: 'NOT_FOUND' })
  @ApiResponse({ status: 409, description: 'BELOW_ZERO: details.most says how many days can be taken away. LEAVE_NOT_STARTED. KEY_USED: the key came with something else before.' })
  addDays(@CurrentUser() user: RequestUser, @Param('employeeId', new IdPipe()) employeeId: string, @Body(new NamedFields(LeaveDaysDto)) dto: Checked<LeaveDaysDto>): Promise<PersonLeaveDto> {
    return this.balances.addDays(user, employeeId, dto);
  }
}
