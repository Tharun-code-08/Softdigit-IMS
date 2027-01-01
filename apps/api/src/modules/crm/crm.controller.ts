import { Body, Controller, Get, HttpCode, Param, ParseUUIDPipe, Patch, Post, Query, Res, UploadedFile, UseGuards, UseInterceptors } from '@nestjs/common';
import { ApiBearerAuth, ApiConsumes, ApiOperation, ApiProperty, ApiPropertyOptional, ApiTags } from '@nestjs/swagger';
import { Transform, Type } from 'class-transformer';
import { IsInt, IsObject, IsOptional, IsString, Max, MaxLength, Min } from 'class-validator';
import type { Response } from 'express';
import { RequiresModule } from '../../common/config/requires-module.decorator';
import { CurrentUser } from '../../common/decorators/current-user.decorator';
import { RequirePermission } from '../../common/decorators/require-permission.decorator';
import { SaveKey } from '../../common/decorators/save-key.decorator';
import type { RequestUser } from '../../common/types/request-user';
import { oneFileUpload } from '../../common/upload/one-file-upload';
import { sendCsv } from './reports/send-csv';
import { ChangeFollowUpDto, PlanFollowUpDto, RecordCallDto, VerifyLeadDto, WriteNoteDto } from './activities/activities.dto';
import { ActivitiesService } from './activities/activities.service';
import { TasksService } from './tasks/tasks.service';
import { PeopleService } from './people/people.service';
import { MeetingsService } from './meetings/meetings.service';
import { ConvertLeadDto, LeadQuotationDto } from './convert/convert.dto';
import { ConvertService } from './convert/convert.service';
import { CrmImportService, MOST_BYTES, tooLarge } from './imports/crm-import.service';
import { CheckLeadImportDto, ReadImportDto, SaveLeadImportDto } from './imports/import.dto';
import { CheckPersonDto, CreateLeadDto, GiveLeadDto, GiveShopDto, LeadFilterDto, LeadListDto, MergePeopleDto, PermissionDto, SetStatusDto, ChangeLeadDto, LabelLeadDto } from './leads/leads.dto';
import { LeadsService } from './leads/leads.service';
import { CrmDashboardService } from './reports/crm-dashboard.service';
import type { CrmSetup } from './setup/crm-setup.schema';
import { TargetsService } from './targets/targets.service';
import { CrmFeature, CrmFeatureGuard } from './setup/crm-feature.guard';
import { CrmSetupService } from './setup/crm-setup.service';

const uuid = new ParseUUIDPipe();
/** The columns of a wide file as JSON are longer than the usual field. */
const LeadFile = oneFileUpload('file', MOST_BYTES, tooLarge, 20_000);

class SearchPageDto {
  @ApiPropertyOptional() @IsOptional() @IsString() @MaxLength(100) q?: string;
  @ApiPropertyOptional() @IsOptional() @Type(() => Number) @IsInt() @Min(1) @Max(10_000) page?: number;
  @ApiPropertyOptional() @IsOptional() @Type(() => Number) @IsInt() @Min(1) @Max(100) limit?: number;
}
class MatchesDto {
  @ApiPropertyOptional() @IsOptional() @IsString() @MaxLength(20) gstin?: string;
}
class EverydaySetupDto {
  @ApiPropertyOptional({ description: 'The version the page read' }) @IsInt() @Min(0) version!: number;
  /** Kept as it was sent: the setup's own schema checks it, and implicit conversion would turn "false" into true. */
  @ApiPropertyOptional({ type: Object }) @Transform(({ obj }) => obj.changes) @IsObject() changes!: Partial<Record<keyof CrmSetup, unknown>>;
}

class GoBackDto {
  @ApiProperty({ description: 'The version the page read' }) @IsInt() @Min(0) version!: number;
  @ApiProperty() @IsInt() @Min(0) to!: number;
}
class MergeStageDto {
  @ApiProperty({ description: 'The version the page read' }) @IsInt() @Min(0) version!: number;
  @ApiProperty() @IsString() @MaxLength(40) pipelineKey!: string;
  @ApiProperty() @IsString() @MaxLength(40) from!: string;
  @ApiProperty() @IsString() @MaxLength(40) into!: string;
}

/**
 * Leads (#1091). Which leads a person reaches is decided in `access/crm-access.ts`, not here; the permission of a
 * route only opens the door. Every route stands in the table of `test/crm-access.e2e-spec.ts`.
 */
@ApiTags('crm')
@ApiBearerAuth()
@RequiresModule('crm')
@UseGuards(CrmFeatureGuard)
@Controller('crm')
export class CrmController {
  constructor(
    private readonly leads: LeadsService,
    private readonly activities: ActivitiesService,
    private readonly tasks: TasksService,
    private readonly meetings: MeetingsService,
    private readonly persons: PeopleService,
    private readonly converting: ConvertService,
    private readonly setups: CrmSetupService,
    private readonly imports: CrmImportService,
    private readonly dashboards: CrmDashboardService,
    private readonly targets: TargetsService,
  ) {}

  // ── lists ─────────────────────────────────────────────────────────────────

  @RequirePermission('crm_lead:read')
  @Get('leads')
  @ApiOperation({ summary: 'Leads this person may see; open ones unless a status or closed=true is asked for' })
  list(@CurrentUser() user: RequestUser, @Query() query: LeadListDto) {
    return this.leads.list(user, query);
  }

  @RequirePermission('crm_lead:read')
  @Get('leads/board')
  board(@CurrentUser() user: RequestUser, @Query() query: LeadFilterDto) {
    return this.leads.board(user, query);
  }

  @RequirePermission('crm_lead:read')
  @Get('leads/summary')
  summary(@CurrentUser() user: RequestUser) {
    return this.leads.summary(user);
  }

  @RequirePermission('crm_lead:read')
  @Get('leads/check')
  @ApiOperation({ summary: 'Whether a phone or email is known, for the Add lead form' })
  check(@CurrentUser() user: RequestUser, @Query() query: CheckPersonDto) {
    return this.leads.check(user, query);
  }

  @RequirePermission('crm_lead:export')
  @CrmFeature('export')
  @Get('leads/export')
  @ApiOperation({ summary: 'The filtered list as CSV, at most 10,000 leads' })
  async export(@CurrentUser() user: RequestUser, @Query() query: LeadFilterDto, @Res() response: Response): Promise<void> {
    sendCsv(response, 'leads.csv', await this.dashboards.exportRows(user, query));
  }

  @RequirePermission('crm_lead:read')
  @Get('my-day')
  async myDay(@CurrentUser() user: RequestUser) {
    const [day, tasks, meetings, birthdays, calls] = await Promise.all([this.activities.myDay(user), this.tasks.ofToday(user), this.meetings.ofToday(user), this.persons.birthdays(user), this.targets.today(user)]);
    return { ...day, tasks, meetings, birthdays, calls };
  }

  @RequirePermission('crm_lead:read')
  @CrmFeature('dashboard')
  @Get('dashboard')
  dashboard(@CurrentUser() user: RequestUser) {
    return this.dashboards.dashboard(user);
  }

  @RequirePermission('crm_lead:read')
  @Get('people')
  people(@CurrentUser() user: RequestUser, @Query() { q, page, limit }: SearchPageDto) {
    return this.leads.people(user, q, page, limit);
  }

  @RequirePermission('crm_lead:manage')
  @Post('people/merge')
  @HttpCode(200)
  merge(@CurrentUser() user: RequestUser, @Body() dto: MergePeopleDto) {
    return this.leads.merge(user, dto);
  }

  @RequirePermission('crm_lead:read')
  @Get('organisations')
  organisations(@CurrentUser() user: RequestUser, @Query() { q, page, limit }: SearchPageDto) {
    return this.leads.organisations(user, q, page, limit);
  }

  @RequirePermission('crm_lead:read')
  @Get('shops/:id/people')
  @ApiOperation({ summary: 'Who can be given leads of this shop; only the person themselves without the right to give leads' })
  assignees(@CurrentUser() user: RequestUser, @Param('id', uuid) id: string) {
    return this.leads.assignees(user, id);
  }

  // ── setup ─────────────────────────────────────────────────────────────────

  @RequirePermission('crm_lead:read')
  @Get('setup')
  setup(@CurrentUser() user: RequestUser) {
    return this.setups.forUser(user);
  }

  @RequirePermission('crm_config:write')
  @Patch('setup')
  @ApiOperation({ summary: 'The parts SoftDigit opened to the shop owner; live at once as a new version' })
  changeSetup(@CurrentUser() user: RequestUser, @Body() { version, changes }: EverydaySetupDto) {
    return this.setups.changeByOwner(user, version, changes);
  }

  @RequirePermission('crm_config:write')
  @Get('setup/versions')
  setupVersions(@CurrentUser() user: RequestUser) {
    return this.setups.versions(user);
  }

  @RequirePermission('crm_config:write')
  @Post('setup/go-back')
  @HttpCode(200)
  @ApiOperation({ summary: 'The parts open to the owner as they were in an earlier version, as a new one. Deals of a merged stage go back with it' })
  goBack(@CurrentUser() user: RequestUser, @Body() { version, to }: GoBackDto) {
    return this.setups.goBackByOwner(user, version, to);
  }

  @RequirePermission('crm_config:write')
  @Post('setup/merge-stage')
  @HttpCode(200)
  @ApiOperation({ summary: 'One sales stage becomes part of another, with its deals. No automation starts' })
  mergeStage(@CurrentUser() user: RequestUser, @Body() { version, ...merge }: MergeStageDto) {
    return this.setups.mergeStage(user, version, merge);
  }

  // ── import ────────────────────────────────────────────────────────────────

  @RequirePermission('crm_lead:import')
  @CrmFeature('import')
  @Get('imports')
  listImports(@CurrentUser() user: RequestUser) {
    return this.imports.list(user);
  }

  @RequirePermission('crm_lead:import')
  @CrmFeature('import')
  @Post('imports/read')
  @HttpCode(200)
  @ApiConsumes('multipart/form-data')
  @UseInterceptors(LeadFile)
  readImport(@CurrentUser() user: RequestUser, @UploadedFile() file: Express.Multer.File | undefined, @Body() { what }: ReadImportDto) {
    return this.imports.read(user, file, what);
  }

  @RequirePermission('crm_lead:import')
  @CrmFeature('import')
  @Get('imports/:id/old-values')
  @ApiOperation({ summary: 'What a list changed, with the values from before, as CSV. Kept for 30 days' })
  async oldValues(@CurrentUser() user: RequestUser, @Param('id', uuid) id: string, @Res() response: Response): Promise<void> {
    sendCsv(response, 'old-values.csv', await this.imports.oldValues(user, id));
  }

  @RequirePermission('crm_lead:import')
  @CrmFeature('import')
  @Post('imports/check')
  @HttpCode(200)
  @ApiConsumes('multipart/form-data')
  @UseInterceptors(LeadFile)
  @ApiOperation({ summary: 'What would happen to every row. Nothing is saved' })
  checkImport(@CurrentUser() user: RequestUser, @UploadedFile() file: Express.Multer.File | undefined, @Body() dto: CheckLeadImportDto) {
    return this.imports.check(user, file, dto);
  }

  @RequirePermission('crm_lead:import')
  @CrmFeature('import')
  @Post('imports')
  @HttpCode(200)
  @ApiConsumes('multipart/form-data')
  @UseInterceptors(LeadFile)
  saveImport(@CurrentUser() user: RequestUser, @UploadedFile() file: Express.Multer.File | undefined, @Body() dto: SaveLeadImportDto) {
    return this.imports.save(user, file, dto);
  }

  @RequirePermission('crm_lead:import')
  @CrmFeature('import')
  @Post('imports/:id/take-back')
  @HttpCode(200)
  takeBackImport(@CurrentUser() user: RequestUser, @Param('id', uuid) id: string) {
    return this.imports.takeBack(user, id);
  }

  // ── one lead ──────────────────────────────────────────────────────────────

  @RequirePermission('crm_lead:write')
  @Post('leads')
  create(@CurrentUser() user: RequestUser, @Body() dto: CreateLeadDto, @SaveKey() key?: string) {
    return this.leads.create(user, dto, key);
  }

  @RequirePermission('crm_lead:read')
  @Get('leads/:id')
  get(@CurrentUser() user: RequestUser, @Param('id', uuid) id: string) {
    return this.leads.get(user, id);
  }

  @RequirePermission('crm_lead:write')
  @Patch('leads/:id')
  update(@CurrentUser() user: RequestUser, @Param('id', uuid) id: string, @Body() dto: ChangeLeadDto) {
    return this.leads.update(user, id, dto);
  }

  @RequirePermission('crm_lead:write')
  @Post('leads/:id/owner')
  @HttpCode(200)
  give(@CurrentUser() user: RequestUser, @Param('id', uuid) id: string, @Body() { ownerId }: GiveLeadDto) {
    return this.leads.give(user, id, ownerId);
  }

  @RequirePermission('crm_lead:company')
  @Post('leads/:id/shop')
  @HttpCode(200)
  giveShop(@CurrentUser() user: RequestUser, @Param('id', uuid) id: string, @Body() { shopId }: GiveShopDto) {
    return this.leads.giveShop(user, id, shopId);
  }

  @RequirePermission('crm_lead:write')
  @Post('leads/:id/status')
  @HttpCode(200)
  setStatus(@CurrentUser() user: RequestUser, @Param('id', uuid) id: string, @Body() dto: SetStatusDto) {
    return this.leads.setStatusByPerson(user, id, dto);
  }

  @RequirePermission('crm_lead:write')
  @Post('leads/:id/labels')
  @HttpCode(200)
  label(@CurrentUser() user: RequestUser, @Param('id', uuid) id: string, @Body() dto: LabelLeadDto) {
    return this.leads.label(user, id, dto);
  }

  @RequirePermission('crm_lead:write')
  @Post('leads/:id/undo')
  @HttpCode(200)
  @ApiOperation({ summary: 'Takes back the last status the program set by itself' })
  undo(@CurrentUser() user: RequestUser, @Param('id', uuid) id: string) {
    return this.leads.undo(user, id);
  }

  @RequirePermission('crm_lead:write')
  @Post('leads/:id/history/:eventId/undo')
  @HttpCode(200)
  @ApiOperation({ summary: 'Takes back one change the program made by itself' })
  takeBack(@CurrentUser() user: RequestUser, @Param('id', uuid) id: string, @Param('eventId', uuid) eventId: string) {
    return this.leads.takeBack(user, id, eventId);
  }

  @RequirePermission('crm_lead:write')
  @Post('leads/:id/permissions')
  @HttpCode(200)
  setPermission(@CurrentUser() user: RequestUser, @Param('id', uuid) id: string, @Body() dto: PermissionDto) {
    return this.leads.setPermission(user, id, dto);
  }

  @Post('leads/:id/verify')
  @HttpCode(200)
  @CrmFeature('aiScore')
  @RequirePermission('crm_lead:write')
  @ApiOperation({ summary: 'What the call to a doubtful lead found' })
  verify(@CurrentUser() user: RequestUser, @Param('id', uuid) id: string, @Body() dto: VerifyLeadDto) {
    return this.activities.verify(user, id, dto);
  }

  @RequirePermission('crm_lead:write')
  @Post('leads/:id/calls')
  @HttpCode(200)
  recordCall(@CurrentUser() user: RequestUser, @Param('id', uuid) id: string, @Body() dto: RecordCallDto, @SaveKey() key?: string) {
    return this.activities.recordCall(user, id, dto, key);
  }

  @RequirePermission('crm_lead:write')
  @Post('leads/:id/notes')
  @HttpCode(200)
  writeNote(@CurrentUser() user: RequestUser, @Param('id', uuid) id: string, @Body() dto: WriteNoteDto, @SaveKey() key?: string) {
    return this.activities.writeNote(user, id, dto, key);
  }

  @RequirePermission('crm_lead:write')
  @Post('leads/:id/follow-ups')
  @HttpCode(200)
  planFollowUp(@CurrentUser() user: RequestUser, @Param('id', uuid) id: string, @Body() dto: PlanFollowUpDto, @SaveKey() key?: string) {
    return this.activities.planFollowUp(user, id, dto, key);
  }

  @RequirePermission('crm_lead:write')
  @Patch('follow-ups/:id')
  changeFollowUp(@CurrentUser() user: RequestUser, @Param('id', uuid) id: string, @Body() dto: ChangeFollowUpDto, @SaveKey() key?: string) {
    return this.activities.changeFollowUp(user, id, dto, key);
  }

  // ── customer and quotation ────────────────────────────────────────────────

  @RequirePermission('crm_lead:convert')
  @Get('leads/:id/customers')
  @ApiOperation({ summary: "Customers of the lead's shop with the same phone, email or GSTIN" })
  matches(@CurrentUser() user: RequestUser, @Param('id', uuid) id: string, @Query() { gstin }: MatchesDto) {
    return this.converting.matches(user, id, gstin);
  }

  @RequirePermission('crm_lead:convert')
  @Post('leads/:id/convert')
  @HttpCode(200)
  convert(@CurrentUser() user: RequestUser, @Param('id', uuid) id: string, @Body() dto: ConvertLeadDto) {
    return this.converting.convert(user, id, dto);
  }

  @RequirePermission('crm_lead:read')
  @CrmFeature('quotations')
  @Get('leads/:id/quotations')
  quotations(@CurrentUser() user: RequestUser, @Param('id', uuid) id: string) {
    return this.converting.quotationsOf(user, id);
  }

  @RequirePermission('crm_lead:quote')
  @CrmFeature('quotations')
  @Post('leads/:id/quotations')
  quote(@CurrentUser() user: RequestUser, @Param('id', uuid) id: string, @Body() dto: LeadQuotationDto) {
    return this.converting.quote(user, id, dto);
  }

  @RequirePermission('crm_lead:quote')
  @CrmFeature('quotations')
  @Post('leads/:id/quotations/:quotationId/send')
  @HttpCode(200)
  sendQuotation(@CurrentUser() user: RequestUser, @Param('id', uuid) id: string, @Param('quotationId', uuid) quotationId: string) {
    return this.converting.sendQuotation(user, id, quotationId);
  }
}
