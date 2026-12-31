import { Controller, Get, Param, Query, Res, UseGuards } from '@nestjs/common';
import { ApiBearerAuth, ApiTags } from '@nestjs/swagger';
import type { Response } from 'express';
import { RequiresModule } from '../../../common/config/requires-module.decorator';
import { CurrentUser } from '../../../common/decorators/current-user.decorator';
import { RequirePermission } from '../../../common/decorators/require-permission.decorator';
import type { RequestUser } from '../../../common/types/request-user';
import { toCsv } from '../../data-import/import-files';
import { CrmFeature, CrmFeatureGuard } from '../setup/crm-feature.guard';
import { CalendarDto, ReportPeriodDto, ReportRecordsDto } from './crm-reports.dto';
import { CrmReportsService } from './crm-reports.service';

/** Sales reports and the calendar (#1094). Every figure is counted over what the person may see. */
@ApiTags('crm')
@ApiBearerAuth()
@RequiresModule('crm')
@UseGuards(CrmFeatureGuard)
@Controller('crm')
export class CrmReportsController {
  constructor(private readonly reports: CrmReportsService) {}

  @RequirePermission('crm_lead:read')
  @CrmFeature('dashboard')
  @Get('reports')
  catalog(@CurrentUser() user: RequestUser) {
    return this.reports.catalog(user);
  }

  @RequirePermission('crm_lead:read')
  @CrmFeature('dashboard')
  @Get('reports/:key')
  run(@CurrentUser() user: RequestUser, @Param('key') key: string, @Query() period: ReportPeriodDto) {
    return this.reports.run(user, key, period);
  }

  @RequirePermission('crm_lead:read')
  @CrmFeature('dashboard')
  @Get('reports/:key/records')
  records(@CurrentUser() user: RequestUser, @Param('key') key: string, @Query() query: ReportRecordsDto) {
    return this.reports.records(user, key, query);
  }

  /** Needs exporting switched on too, which the service checks. */
  @RequirePermission('crm_lead:export')
  @CrmFeature('dashboard')
  @Get('reports/:key/export')
  async export(@CurrentUser() user: RequestUser, @Param('key') key: string, @Query() period: ReportPeriodDto, @Res() response: Response): Promise<void> {
    const file = toCsv(await this.reports.exportRows(user, key, period));
    response.set({ 'Content-Type': 'text/csv; charset=utf-8', 'Content-Disposition': 'attachment; filename="report.csv"', 'Cache-Control': 'no-store' });
    response.send(file);
  }

  @RequirePermission('crm_lead:read')
  @Get('calendar')
  calendar(@CurrentUser() user: RequestUser, @Query() { month }: CalendarDto) {
    return this.reports.calendar(user, month);
  }
}
