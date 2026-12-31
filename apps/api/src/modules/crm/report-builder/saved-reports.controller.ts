import { Body, Controller, Delete, Get, HttpCode, Param, ParseUUIDPipe, Patch, Post, Query, Res, UseGuards } from '@nestjs/common';
import { ApiBearerAuth, ApiTags } from '@nestjs/swagger';
import type { Response } from 'express';
import { RequiresModule } from '../../../common/config/requires-module.decorator';
import { CurrentUser } from '../../../common/decorators/current-user.decorator';
import { RequirePermission } from '../../../common/decorators/require-permission.decorator';
import type { RequestUser } from '../../../common/types/request-user';
import { CrmFeature, CrmFeatureGuard } from '../setup/crm-feature.guard';
import { PreviewReportDto, ReportFieldsDto, ReportFileDto, SaveReportDto, SavedListDto } from './saved-reports.dto';
import { SavedReportsService } from './saved-reports.service';

const uuid = new ParseUUIDPipe();

/** The report builder (#1097): switched on per company, and every run shows only what its reader may see. */
@ApiTags('crm')
@ApiBearerAuth()
@RequiresModule('crm')
@UseGuards(CrmFeatureGuard)
@CrmFeature('reportBuilder')
@Controller('crm/saved-reports')
export class SavedReportsController {
  constructor(private readonly reports: SavedReportsService) {}

  @RequirePermission('crm_lead:read')
  @Get()
  list(@CurrentUser() user: RequestUser, @Query() { dashboard }: SavedListDto) {
    return this.reports.list(user, dashboard === 'true');
  }

  @RequirePermission('crm_lead:read')
  @Get('fields')
  fields(@CurrentUser() user: RequestUser, @Query() { dataset }: ReportFieldsDto) {
    return this.reports.fields(user, dataset);
  }

  @RequirePermission('crm_lead:manage')
  @Get('recipients')
  recipients(@CurrentUser() user: RequestUser) {
    return this.reports.people(user);
  }

  @RequirePermission('crm_lead:manage')
  @Post()
  create(@CurrentUser() user: RequestUser, @Body() dto: SaveReportDto) {
    return this.reports.create(user, dto);
  }

  @RequirePermission('crm_lead:manage')
  @Post('preview')
  @HttpCode(200)
  preview(@CurrentUser() user: RequestUser, @Body() dto: PreviewReportDto) {
    return this.reports.preview(user, dto.definition);
  }

  @RequirePermission('crm_lead:manage')
  @Patch(':id')
  change(@CurrentUser() user: RequestUser, @Param('id', uuid) id: string, @Body() dto: SaveReportDto) {
    return this.reports.change(user, id, dto);
  }

  @RequirePermission('crm_lead:manage')
  @Delete(':id')
  remove(@CurrentUser() user: RequestUser, @Param('id', uuid) id: string) {
    return this.reports.remove(user, id);
  }

  @RequirePermission('crm_lead:read')
  @Get(':id/run')
  run(@CurrentUser() user: RequestUser, @Param('id', uuid) id: string) {
    return this.reports.run(user, id);
  }

  /** Needs exporting switched on too, which the service checks. */
  @RequirePermission('crm_lead:export')
  @Get(':id/export')
  async export(@CurrentUser() user: RequestUser, @Param('id', uuid) id: string, @Query() { format }: ReportFileDto, @Res() response: Response): Promise<void> {
    const file = await this.reports.file(user, id, format ?? 'csv');
    // The name may hold letters a header cannot; the pages name the file themselves.
    response.set({ 'Content-Type': file.contentType, 'Content-Disposition': `attachment; filename="report.${format ?? 'csv'}"`, 'Cache-Control': 'no-store' });
    response.send(file.content);
  }
}
