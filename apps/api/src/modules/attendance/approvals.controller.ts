import { Body, Controller, Get, Post, Query, UseGuards } from '@nestjs/common';
import { ApiBearerAuth, ApiBody, ApiExtraModels, ApiOperation, ApiQuery, ApiResponse, ApiTags, getSchemaPath } from '@nestjs/swagger';
import { HrPages } from '../../common/auth/hr-door.guard';
import { RequiresModule } from '../../common/config/requires-module.decorator';
import { CurrentUser } from '../../common/decorators/current-user.decorator';
import { RequirePermission } from '../../common/decorators/require-permission.decorator';
import type { RequestUser } from '../../common/types/request-user';
import { HrAttendanceGuard } from '../hr-setup/hr-attendance.guard';
import { NamedFields, type Checked } from '../hr-setup/refusals';
import {
  ApprovalCountsAnswerDto, ApprovalsAnswerDto, CountApprovalsDto, DecidedAnswerDto, DecideRequestsDto, ListApprovalsDto, type ApprovalCountsDto, type DecidedDto,
} from './approvals.dto';
import { ApprovalsService, type Approval, type ApprovalsPage } from './approvals.service';
import { AttendanceChangesService, type Results } from './attendance-changes.service';
import { ResultsAnswerDto } from './attendance.dto';

/** What waits for HR. A check-in, an automatic end, a day and a phone are decided at the addresses of attendance and of the phones. */
@ApiTags('hr-approvals')
@ApiBearerAuth()
@RequiresModule('employees')
@HrPages()
@UseGuards(HrAttendanceGuard)
@RequirePermission('employee:write')
@ApiResponse({ status: 403, description: 'Attendance is not switched on for the company, or the right is missing. With an HR role also: only the Owner and HR see and decide this.' })
@Controller('hr-approvals')
export class ApprovalsController {
  constructor(
    private readonly approvals: ApprovalsService,
    private readonly changes: AttendanceChangesService,
  ) {}

  @Get()
  @ApiOperation({ summary: 'What waits for HR about the days since the first of last month, who waits longest first; or what HR decided in the last 30 days, newest first' })
  @ApiQuery({ type: ListApprovalsDto })
  @ApiExtraModels(ApprovalsAnswerDto, DecidedAnswerDto)
  @ApiResponse({ status: 200, description: 'The second one with tab=DECIDED', schema: { oneOf: [{ $ref: getSchemaPath(ApprovalsAnswerDto) }, { $ref: getSchemaPath(DecidedAnswerDto) }] } })
  @ApiResponse({ status: 400, description: 'details.field names the field that is wrong.' })
  list(@CurrentUser() user: RequestUser, @Query(new NamedFields(ListApprovalsDto)) query: Checked<ListApprovalsDto>): Promise<ApprovalsPage<Approval | DecidedDto>> {
    return this.approvals.list(user, query);
  }

  @Get('counts')
  @ApiOperation({ summary: 'How many lines the list has, of each kind and in all: the number in the menu' })
  @ApiQuery({ type: CountApprovalsDto })
  @ApiResponse({ status: 200, type: ApprovalCountsAnswerDto })
  @ApiResponse({ status: 400, description: 'details.field names the field that is wrong.' })
  counts(@CurrentUser() user: RequestUser, @Query(new NamedFields(CountApprovalsDto)) query: Checked<CountApprovalsDto>): Promise<ApprovalCountsDto> {
    return this.approvals.counts(user, query);
  }

  @Post('corrections/decide')
  @ApiOperation({ summary: 'Say yes or no to requests for a correction, with an answer for each. A yes corrects the day, and the answer says what it became' })
  @ApiBody({ type: DecideRequestsDto })
  @ApiResponse({ status: 201, type: ResultsAnswerDto })
  @ApiResponse({ status: 400, description: 'details.field names the field that is wrong. Nothing was saved. What is wrong with one request stands in its line of the answer.' })
  decide(@CurrentUser() user: RequestUser, @Body(new NamedFields(DecideRequestsDto)) dto: Checked<DecideRequestsDto>): Promise<Results> {
    return this.changes.decideRequests(user, dto);
  }
}
