import { Body, Controller, Get, Header, HttpCode, Param, Post, Query, Req } from '@nestjs/common';
import { ApiBearerAuth, ApiBody, ApiOperation, ApiResponse, ApiTags } from '@nestjs/swagger';
import { Throttle } from '@nestjs/throttler';
import type { Request } from 'express';
import { RequiresModule } from '../../common/config/requires-module.decorator';
import { AllowStaff } from '../../common/decorators/allow-staff.decorator';
import { AuthenticatedOnly } from '../../common/decorators/authenticated-only.decorator';
import { CurrentUser } from '../../common/decorators/current-user.decorator';
import type { RequestUser } from '../../common/types/request-user';
import { HR_APP_LIMIT } from '../hr-app/hr-app-limits';
import { NamedFields, type Checked } from '../hr-setup/refusals';
import { IdPipe } from './leave-fields';
import { DecideTeamRequestDto, ListTeamRequestsDto, TeamCalendarAnswerDto, TeamCalendarQueryDto, TeamRequestAnswerDto, TeamRequestsAnswerDto, type TeamRequestDetailDto } from './team.dto';
import { TeamService } from './team.service';

/** The HR app: what a manager decides about their people. */
@ApiTags('hr-team')
@ApiBearerAuth()
@RequiresModule('employees')
@Throttle(HR_APP_LIMIT)
@AuthenticatedOnly('only requests that wait or waited for the caller, and the people who report to them')
@ApiResponse({ status: 400, description: 'details.field names the field that is wrong. Without it: not called from the HR app.' })
@ApiResponse({ status: 401, description: 'PHONE_SIGNED_OUT: this phone was signed out and has no newer sign-in.' })
@ApiResponse({ status: 403, description: 'LEAVE_OFF, or NO_TEAM: the last working day of the caller is over.' })
@Controller('hr/team')
export class TeamController {
  constructor(private readonly team: TeamService) {}

  @AllowStaff()
  @Get('requests')
  @Header('Cache-Control', 'no-store')
  @ApiOperation({ summary: 'HR app: the requests that wait for the caller, or those that did' })
  @ApiResponse({ status: 200, type: TeamRequestsAnswerDto })
  list(@CurrentUser() user: RequestUser, @Req() req: Request, @Query(new NamedFields(ListTeamRequestsDto)) query: Checked<ListTeamRequestsDto>) {
    return this.team.list(user, req.headers, query);
  }

  @AllowStaff()
  @Get('requests/:id')
  @Header('Cache-Control', 'no-store')
  @ApiOperation({ summary: 'HR app: one request that waits for the caller, or did' })
  @ApiResponse({ status: 200, type: TeamRequestAnswerDto })
  @ApiResponse({ status: 404, description: 'REQUEST_NOT_FOUND, also for a request that never waited for the caller.' })
  one(@CurrentUser() user: RequestUser, @Req() req: Request, @Param('id', new IdPipe()) id: string): Promise<TeamRequestDetailDto> {
    return this.team.one(user, req.headers, id);
  }

  @AllowStaff()
  @Post('requests/:id/decide')
  @HttpCode(200)
  @Header('Cache-Control', 'no-store')
  @ApiOperation({ summary: 'HR app: yes or no to a request that waits for the caller. Answers with the request as it is then' })
  @ApiBody({ type: DecideTeamRequestDto })
  @ApiResponse({ status: 200, type: TeamRequestAnswerDto })
  @ApiResponse({ status: 404, description: 'REQUEST_NOT_FOUND' })
  @ApiResponse({ status: 409, description: 'ALREADY_DECIDED (details: status, by, at, inPlaceOf), MOVED_ON (details.decides), COUNT_CHANGED (details.count), NOT_ENOUGH_LEAVE, NOT_WORKING_THEN, OVERLAPS, NOTHING_TO_COUNT, HAS_CLOSED_DAYS, NOT_POSSIBLE (a correction; the message says why).' })
  decide(@CurrentUser() user: RequestUser, @Req() req: Request, @Param('id', new IdPipe()) id: string, @Body(new NamedFields(DecideTeamRequestDto)) body: Checked<DecideTeamRequestDto>): Promise<TeamRequestDetailDto> {
    return this.team.decide(user, req.headers, id, body);
  }

  @AllowStaff()
  @Get('calendar')
  @Header('Cache-Control', 'no-store')
  @ApiOperation({ summary: 'HR app: leave, days off and holidays of the people who report to the caller; for an Owner of everybody. Never the type of the leave' })
  @ApiResponse({ status: 200, type: TeamCalendarAnswerDto })
  calendar(@CurrentUser() user: RequestUser, @Req() req: Request, @Query(new NamedFields(TeamCalendarQueryDto)) query: Checked<TeamCalendarQueryDto>) {
    return this.team.calendar(user, req.headers, query);
  }
}
