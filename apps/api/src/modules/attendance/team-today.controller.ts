import { Controller, Get, Header, Param, Query, Req } from '@nestjs/common';
import { ApiBearerAuth, ApiOperation, ApiResponse, ApiTags } from '@nestjs/swagger';
import { Throttle } from '@nestjs/throttler';
import type { Request } from 'express';
import { RequiresModule } from '../../common/config/requires-module.decorator';
import { AllowStaff } from '../../common/decorators/allow-staff.decorator';
import { AuthenticatedOnly } from '../../common/decorators/authenticated-only.decorator';
import { CurrentUser } from '../../common/decorators/current-user.decorator';
import type { RequestUser } from '../../common/types/request-user';
import { HR_APP_LIMIT } from '../hr-app/hr-app-limits';
import { IdPipe } from '../hr-leave/leave-fields';
import { NamedFields, type Checked } from '../hr-setup/refusals';
import { TeamMemberAnswerDto, TeamMemberQueryDto, type TeamMemberDto } from './team-member.dto';
import { TeamOnTimeAnswerDto, TeamOnTimeQueryDto, TeamTodayAnswerDto, type TeamOnTimeDto, type TeamTodayDto } from './team-today.dto';
import { TeamTodayService } from './team-today.service';

/** The HR app: where the people of a manager are today, and one of them. */
@ApiTags('hr-team')
@ApiBearerAuth()
@RequiresModule('employees')
@Throttle(HR_APP_LIMIT)
@AuthenticatedOnly('only the people who report to the caller; for an Owner everybody')
@ApiResponse({ status: 400, description: 'details.field names the field that is wrong. Without it: not called from the HR app.' })
@ApiResponse({ status: 401, description: 'PHONE_SIGNED_OUT: this phone was signed out and has no newer sign-in.' })
@ApiResponse({ status: 403, description: 'ATTENDANCE_OFF, or NO_TEAM: the last working day of the caller is over.' })
@Controller('hr/team')
export class TeamTodayController {
  constructor(private readonly team: TeamTodayService) {}

  @AllowStaff()
  @Get('today')
  @Header('Cache-Control', 'no-store')
  @ApiOperation({ summary: 'HR app: who of the team is in, late, not in or on leave today. Never a photo, a distance, pay or the type of leave' })
  @ApiResponse({ status: 200, type: TeamTodayAnswerDto })
  today(@CurrentUser() user: RequestUser, @Req() req: Request): Promise<TeamTodayDto> {
    return this.team.today(user, req.headers);
  }

  @AllowStaff()
  @Get('on-time')
  @Header('Cache-Control', 'no-store')
  @ApiOperation({ summary: 'HR app: how many of the team came on time, for the chart' })
  @ApiResponse({ status: 200, type: TeamOnTimeAnswerDto })
  onTime(@CurrentUser() user: RequestUser, @Req() req: Request, @Query(new NamedFields(TeamOnTimeQueryDto)) { range }: Checked<TeamOnTimeQueryDto>): Promise<TeamOnTimeDto> {
    return this.team.onTime(user, req.headers, range);
  }

  @AllowStaff()
  @Get('people/:id')
  @Header('Cache-Control', 'no-store')
  @ApiOperation({ summary: 'HR app: one of the team: today, a month of days, and their leave and permission. Never a photo, a distance, pay, the type or the reason of leave, or a balance' })
  @ApiResponse({ status: 200, type: TeamMemberAnswerDto })
  @ApiResponse({ status: 404, description: 'PERSON_NOT_FOUND: not in the team of the caller today, or nobody at all.' })
  member(@CurrentUser() user: RequestUser, @Req() req: Request, @Param('id', new IdPipe()) id: string, @Query(new NamedFields(TeamMemberQueryDto)) { month }: Checked<TeamMemberQueryDto>): Promise<TeamMemberDto> {
    return this.team.member(user, req.headers, id, month);
  }
}
