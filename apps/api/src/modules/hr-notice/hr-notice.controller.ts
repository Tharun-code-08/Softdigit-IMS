import { Body, Controller, Get, HttpCode, Param, ParseUUIDPipe, Post, Put, Query, UseGuards } from '@nestjs/common';
import { ApiBearerAuth, ApiBody, ApiOperation, ApiResponse, ApiTags } from '@nestjs/swagger';
import { HrPages } from '../../common/auth/hr-door.guard';
import { RequiresModule } from '../../common/config/requires-module.decorator';
import { CurrentUser } from '../../common/decorators/current-user.decorator';
import { RequirePermission } from '../../common/decorators/require-permission.decorator';
import type { RequestUser } from '../../common/types/request-user';
import { requireCompanyId } from '../../common/utils/shop-scope';
import { FeatureFlagsService } from '../../common/workflow-engine/ops/feature-flags.service';
import { NamedFields, type Checked } from '../hr-setup/refusals';
import {
  ListNoticePeopleDto, NoticeAnswerDto, NoticeAvailableAnswerDto, NoticeDraftAnswerDto, NoticeOverviewAnswerDto, NoticePeopleAnswerDto, NoticePersonAnswerDto,
  PublishNoticeDto, SaveNoticeDraftDto, SignedOnPaperDto, type NoticeDraftDto, type NoticeDto, type NoticeOverviewDto, type NoticePersonDto,
} from './hr-notice.dto';
import { BankYes } from './bank-yes.service';
import { HrNoticeGuard } from './hr-notice.guard';
import { HrNoticeService } from './hr-notice.service';
import { NoticePeopleService } from './notice-people.service';

const FIELD = 'details.field names the field that is wrong.';

@ApiTags('hr-notice')
@ApiBearerAuth()
@RequiresModule('employees')
@HrPages()
@ApiResponse({ status: 403, description: 'NOT_SWITCHED_ON, or the right is missing.' })
@Controller('hr-notice')
export class HrNoticeController {
  constructor(
    private readonly notices: HrNoticeService,
    private readonly people: NoticePeopleService,
    private readonly flags: FeatureFlagsService,
    private readonly bankYes: BankYes,
  ) {}

  @RequirePermission('employee:read')
  @Get('available')
  @ApiOperation({ summary: 'Whether the privacy notice is switched on for this company; also answers while it is off' })
  @ApiResponse({ status: 200, type: NoticeAvailableAnswerDto })
  async available(@CurrentUser() user: RequestUser): Promise<{ available: boolean; bankYesNeeded: boolean }> {
    const companyId = requireCompanyId(user);
    return { available: await this.flags.isEnabled(companyId, 'hr-notice'), bankYesNeeded: await this.bankYes.isNeeded(companyId) };
  }

  @UseGuards(HrNoticeGuard)
  @RequirePermission('employee:write')
  @Get()
  @ApiOperation({ summary: 'The draft and all versions of the privacy notice' })
  @ApiResponse({ status: 200, type: NoticeOverviewAnswerDto })
  overview(@CurrentUser() user: RequestUser): Promise<NoticeOverviewDto> {
    return this.notices.overview(user);
  }

  @UseGuards(HrNoticeGuard)
  @RequirePermission('employee:write')
  @Put('draft')
  @ApiOperation({ summary: 'Save the draft, also unfinished' })
  @ApiBody({ type: SaveNoticeDraftDto })
  @ApiResponse({ status: 200, type: NoticeDraftAnswerDto })
  @ApiResponse({ status: 400, description: FIELD })
  @ApiResponse({ status: 409, description: 'CHANGED_MEANWHILE, with details.by and details.at.' })
  saveDraft(@CurrentUser() user: RequestUser, @Body(new NamedFields(SaveNoticeDraftDto)) dto: Checked<SaveNoticeDraftDto>): Promise<NoticeDraftDto> {
    return this.notices.saveDraft(user, dto);
  }

  @UseGuards(HrNoticeGuard)
  @RequirePermission('employee:write')
  @Post('publish')
  @ApiOperation({ summary: 'Make the draft the next version. Everybody is asked to read it from its first day on' })
  @ApiBody({ type: PublishNoticeDto })
  @ApiResponse({ status: 201, type: NoticeAnswerDto })
  @ApiResponse({ status: 400, description: `NOTICE_NOT_FINISHED, BAD_FIRST_DAY. ${FIELD}` })
  @ApiResponse({ status: 404, description: 'NO_DRAFT.' })
  @ApiResponse({ status: 409, description: 'NOTICE_COMING, CHANGED_MEANWHILE.' })
  publish(@CurrentUser() user: RequestUser, @Body(new NamedFields(PublishNoticeDto)) dto: Checked<PublishNoticeDto>): Promise<NoticeDto> {
    return this.notices.publish(user, dto);
  }

  @UseGuards(HrNoticeGuard)
  @RequirePermission('employee:write')
  @Post(':id/take-back')
  @HttpCode(200)
  @ApiOperation({ summary: 'Make a version that has not started the draft again' })
  @ApiResponse({ status: 200, type: NoticeDraftAnswerDto })
  @ApiResponse({ status: 404, description: 'NOTICE_NOT_FOUND.' })
  @ApiResponse({ status: 409, description: 'NOTICE_STARTED, DRAFT_EXISTS, NOTICE_ANSWERED.' })
  takeBack(@CurrentUser() user: RequestUser, @Param('id', new ParseUUIDPipe()) id: string): Promise<NoticeDraftDto> {
    return this.notices.takeBack(user, id);
  }

  @UseGuards(HrNoticeGuard)
  @RequirePermission('employee:write')
  @Get('people')
  @ApiOperation({ summary: 'Who has read the notice, and what they said about the bank account; one line for each working person' })
  @ApiResponse({ status: 200, type: NoticePeopleAnswerDto })
  listPeople(@CurrentUser() user: RequestUser, @Query() query: ListNoticePeopleDto) {
    return this.people.list(user, query);
  }

  @UseGuards(HrNoticeGuard)
  @RequirePermission('employee:write')
  @Get('people/:employeeId')
  @ApiOperation({ summary: 'The same for one employee' })
  @ApiResponse({ status: 200, type: NoticePersonAnswerDto })
  @ApiResponse({ status: 404, description: 'EMPLOYEE_NOT_FOUND.' })
  person(@CurrentUser() user: RequestUser, @Param('employeeId', new ParseUUIDPipe()) employeeId: string): Promise<NoticePersonDto> {
    return this.people.person(user, employeeId);
  }

  @UseGuards(HrNoticeGuard)
  @RequirePermission('employee:write')
  @Post('paper')
  @HttpCode(200)
  @ApiOperation({ summary: 'Note what an employee signed on paper' })
  @ApiBody({ type: SignedOnPaperDto })
  @ApiResponse({ status: 200, type: NoticePersonAnswerDto })
  @ApiResponse({ status: 400, description: `NOTHING_SIGNED, SIGNED_TOO_EARLY, SIGNED_TOO_LATE. ${FIELD}` })
  @ApiResponse({ status: 404, description: 'EMPLOYEE_NOT_FOUND, NOTICE_NOT_FOUND.' })
  signed(@CurrentUser() user: RequestUser, @Body(new NamedFields(SignedOnPaperDto)) dto: Checked<SignedOnPaperDto>): Promise<NoticePersonDto> {
    return this.people.signed(user, dto);
  }
}
