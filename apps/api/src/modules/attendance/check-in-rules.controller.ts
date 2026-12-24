import { Body, Controller, Delete, Get, Param, ParseUUIDPipe, Post, UseGuards } from '@nestjs/common';
import { ApiBearerAuth, ApiBody, ApiOperation, ApiResponse, ApiTags } from '@nestjs/swagger';
import { HrPages } from '../../common/auth/hr-door.guard';
import { RequiresModule } from '../../common/config/requires-module.decorator';
import { CurrentUser } from '../../common/decorators/current-user.decorator';
import { RequirePermission } from '../../common/decorators/require-permission.decorator';
import type { RequestUser } from '../../common/types/request-user';
import { HrAttendanceGuard } from '../hr-setup/hr-attendance.guard';
import { NamedFields, type Checked } from '../hr-setup/refusals';
import { CheckInRuleTakenBackAnswerDto, PersonCheckInRuleAnswerDto, PersonCheckInRulesAnswerDto, SetCheckInRuleDto, type PersonCheckInRuleDto, type PersonCheckInRulesDto } from './check-in-rules.dto';
import { CheckInRulesService } from './check-in-rules.service';

@ApiTags('check-in-rules')
@ApiBearerAuth()
@RequiresModule('employees')
@HrPages()
@UseGuards(HrAttendanceGuard)
@ApiResponse({ status: 403, description: "Attendance is not switched on for the company, or the right is missing. With an HR role also: only the Owner and HR change this, and only the Owner for themselves." })
@ApiResponse({ status: 404, description: 'No such employee, or no such rule of them, in the company.' })
@Controller('check-in-rules/:employeeId')
export class CheckInRulesController {
  constructor(private readonly rules: CheckInRulesService) {}

  @RequirePermission('employee:read')
  @Get()
  @ApiOperation({ summary: 'How this person checks in today, and the coming changes' })
  @ApiResponse({ status: 200, type: PersonCheckInRulesAnswerDto })
  of(@CurrentUser() user: RequestUser, @Param('employeeId', new ParseUUIDPipe()) employeeId: string): Promise<PersonCheckInRulesDto> {
    return this.rules.of(user, employeeId);
  }

  @RequirePermission('employee:write')
  @Post()
  @ApiOperation({ summary: 'Set how this person checks in from a day on, until the next rule' })
  @ApiBody({ type: SetCheckInRuleDto })
  @ApiResponse({ status: 201, type: PersonCheckInRuleAnswerDto })
  @ApiResponse({ status: 400, description: 'details.field names the field that is wrong. Nothing was saved.' })
  set(@CurrentUser() user: RequestUser, @Param('employeeId', new ParseUUIDPipe()) employeeId: string, @Body(new NamedFields(SetCheckInRuleDto)) dto: Checked<SetCheckInRuleDto>): Promise<PersonCheckInRuleDto> {
    return this.rules.set(user, employeeId, dto);
  }

  @RequirePermission('employee:write')
  @Delete(':id')
  @ApiOperation({ summary: 'Take back a rule that has not started' })
  @ApiResponse({ status: 200, type: CheckInRuleTakenBackAnswerDto })
  @ApiResponse({ status: 409, description: 'This rule has started.' })
  takeBack(@CurrentUser() user: RequestUser, @Param('employeeId', new ParseUUIDPipe()) employeeId: string, @Param('id', new ParseUUIDPipe()) id: string): Promise<{ ok: true }> {
    return this.rules.takeBack(user, employeeId, id);
  }
}
