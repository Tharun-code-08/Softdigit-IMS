import { Body, Controller, Get, HttpCode, Param, ParseUUIDPipe, Post, UseGuards } from '@nestjs/common';
import { ApiBearerAuth, ApiBody, ApiOperation, ApiResponse, ApiTags } from '@nestjs/swagger';
import { HrPages } from '../../common/auth/hr-door.guard';
import { RequiresModule } from '../../common/config/requires-module.decorator';
import { CurrentUser } from '../../common/decorators/current-user.decorator';
import { RequirePermission } from '../../common/decorators/require-permission.decorator';
import type { RequestUser } from '../../common/types/request-user';
import { HrPeopleGuard } from '../hr-setup/hr-people.guard';
import { NamedFields, type Checked } from '../hr-setup/refusals';
import { HrJobService } from './hr-job.service';
import { ChangeJobDto, ChangeJoiningDayDto, JobAnswerDto, SetLastDayDto, TakeBackJobChangeDto, TakeBackLastDayDto, type JobDto } from './job.dto';

const FIELD = 'details.field names the field that is wrong. Nothing was saved.';
const Id = () => Param('employeeId', new ParseUUIDPipe());

@ApiTags('employee-job')
@ApiBearerAuth()
@RequiresModule('employees')
@HrPages()
@UseGuards(HrPeopleGuard)
@ApiResponse({ status: 403, description: 'NOT_SWITCHED_ON, or the right is missing. With an HR role also: only the Owner and HR change this, and only the Owner for themselves.' })
@ApiResponse({ status: 404, description: 'NOT_FOUND: no such employee in the company.' })
@Controller('employees/:employeeId')
export class HrJobController {
  constructor(private readonly jobs: HrJobService) {}

  @RequirePermission('employee:write')
  @Get('job')
  @ApiOperation({ summary: 'The job of an employee from which day on, their joining day and their last day' })
  @ApiResponse({ status: 200, type: JobAnswerDto })
  of(@CurrentUser() user: RequestUser, @Id() employeeId: string): Promise<JobDto> {
    return this.jobs.of(user, employeeId);
  }

  @RequirePermission('employee:write')
  @Post('job')
  @HttpCode(200)
  @ApiOperation({ summary: 'Change the job from a day on. Fields that are not sent stay as they are, and a later change keeps what it changed itself' })
  @ApiBody({ type: ChangeJobDto })
  @ApiResponse({ status: 200, type: JobAnswerDto })
  @ApiResponse({ status: 400, description: `DAY_TOO_EARLY, DAY_TOO_LATE, BEFORE_JOINING, AFTER_LAST_DAY, SHOP_NOT_FOUND, DEPARTMENT_NOT_FOUND, DEPARTMENT_ARCHIVED, MANAGER_NOT_FOUND, MANAGER_NOT_HERE, OWN_MANAGER, MANAGER_LOOP. ${FIELD}` })
  @ApiResponse({ status: 409, description: 'CHANGED_MEANWHILE, with details.by and details.at.' })
  change(@CurrentUser() user: RequestUser, @Id() employeeId: string, @Body(new NamedFields(ChangeJobDto)) dto: Checked<ChangeJobDto>): Promise<JobDto> {
    return this.jobs.change(user, employeeId, dto);
  }

  @RequirePermission('employee:write')
  @Post('job/take-back')
  @HttpCode(200)
  @ApiOperation({ summary: 'Take back a change that has not started' })
  @ApiBody({ type: TakeBackJobChangeDto })
  @ApiResponse({ status: 200, type: JobAnswerDto })
  @ApiResponse({ status: 400, description: `MANAGER_LOOP. ${FIELD}` })
  @ApiResponse({ status: 404, description: 'NOT_FOUND, NO_CHANGE_THEN.' })
  @ApiResponse({ status: 409, description: 'CHANGE_HAS_STARTED, CHANGED_MEANWHILE.' })
  takeBack(@CurrentUser() user: RequestUser, @Id() employeeId: string, @Body(new NamedFields(TakeBackJobChangeDto)) dto: Checked<TakeBackJobChangeDto>): Promise<JobDto> {
    return this.jobs.takeBack(user, employeeId, dto);
  }

  @RequirePermission('employee:write')
  @Post('joining-day')
  @HttpCode(200)
  @ApiOperation({ summary: 'Put the joining day right. A change of the job from the old one moves with it' })
  @ApiBody({ type: ChangeJoiningDayDto })
  @ApiResponse({ status: 200, type: JobAnswerDto })
  @ApiResponse({ status: 400, description: `DAY_TOO_LATE, AFTER_LAST_DAY, AFTER_JOB_CHANGE, WORKED_BEFORE, UNDER_14. ${FIELD}` })
  @ApiResponse({ status: 409, description: 'CHANGED_MEANWHILE.' })
  changeJoiningDay(@CurrentUser() user: RequestUser, @Id() employeeId: string, @Body(new NamedFields(ChangeJoiningDayDto)) dto: Checked<ChangeJoiningDayDto>): Promise<JobDto> {
    return this.jobs.changeJoiningDay(user, employeeId, dto);
  }

  @RequirePermission('employee:write')
  @Post('last-day')
  @HttpCode(200)
  @ApiOperation({ summary: 'Enter the last day, or another one. Changes of the job after it are taken back, and the login for the HR app closes by itself' })
  @ApiBody({ type: SetLastDayDto })
  @ApiResponse({ status: 200, type: JobAnswerDto })
  @ApiResponse({ status: 400, description: `DAY_TOO_EARLY, DAY_TOO_LATE, BEFORE_JOINING, WORKED_AFTER, REASON_MISSING, DEPARTMENT_ARCHIVED. ${FIELD}` })
  @ApiResponse({ status: 409, description: 'CHANGED_MEANWHILE.' })
  setLastDay(@CurrentUser() user: RequestUser, @Id() employeeId: string, @Body(new NamedFields(SetLastDayDto)) dto: Checked<SetLastDayDto>): Promise<JobDto> {
    return this.jobs.setLastDay(user, employeeId, dto);
  }

  @RequirePermission('employee:write')
  @Post('last-day/take-back')
  @HttpCode(200)
  @ApiOperation({ summary: 'The person stays. A login that was closed because of the last day opens again' })
  @ApiBody({ type: TakeBackLastDayDto })
  @ApiResponse({ status: 200, type: JobAnswerDto })
  @ApiResponse({ status: 400, description: 'DEPARTMENT_ARCHIVED: it was put in the archive after they left.' })
  @ApiResponse({ status: 409, description: 'NO_LAST_DAY, CHANGED_MEANWHILE.' })
  takeBackLastDay(@CurrentUser() user: RequestUser, @Id() employeeId: string, @Body(new NamedFields(TakeBackLastDayDto)) dto: Checked<TakeBackLastDayDto>): Promise<JobDto> {
    return this.jobs.takeBackLastDay(user, employeeId, dto);
  }
}
