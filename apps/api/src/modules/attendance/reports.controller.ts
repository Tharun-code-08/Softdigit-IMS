import { Body, Controller, Get, HttpCode, Param, Post, Query, Res, UseGuards } from '@nestjs/common';
import { ApiBearerAuth, ApiBody, ApiOperation, ApiParam, ApiProduces, ApiQuery, ApiResponse, ApiTags } from '@nestjs/swagger';
import type { Response } from 'express';
import { HrPages } from '../../common/auth/hr-door.guard';
import { RequiresModule } from '../../common/config/requires-module.decorator';
import { CurrentUser } from '../../common/decorators/current-user.decorator';
import { RequirePermission } from '../../common/decorators/require-permission.decorator';
import { TYPES } from '../../common/spreadsheets/table-file';
import type { RequestUser } from '../../common/types/request-user';
import { RequiresPlanFeature } from '../billing/decorators/requires-plan-feature.decorator';
import { HrAttendanceGuard } from '../hr-setup/hr-attendance.guard';
import { NamedFields, type Checked } from '../hr-setup/refusals';
import { REPORTS } from './report-lines';
import { DayLinesAnswerDto, PersonLinesAnswerDto, ReportDto, ReportFileDto, ReportNameDto } from './reports.dto';
import { AttendanceReportsService } from './reports.service';

const WRONG = { status: 400, description: 'details.field names the field that is wrong.' };

/** The reports of HR about attendance, for at most 92 days. Not those of the module Reports. */
@ApiTags('attendance')
@ApiBearerAuth()
@RequiresModule('employees')
@HrPages()
@UseGuards(HrAttendanceGuard)
@RequirePermission('employee:write')
@ApiResponse({ status: 403, description: 'Attendance is not switched on for the company, or the right is missing. With an HR role also: only the Owner and HR see this.' })
@Controller('attendance/reports')
export class AttendanceReportsController {
  constructor(private readonly reports: AttendanceReportsService) {}

  @Get('attendance')
  @ApiOperation({ summary: 'A line for each person: how many days with which result, late, worked, and what waits' })
  @ApiQuery({ type: ReportDto })
  @ApiResponse({ status: 200, type: PersonLinesAnswerDto })
  @ApiResponse(WRONG)
  attendance(@CurrentUser() user: RequestUser, @Query(new NamedFields(ReportDto)) query: Checked<ReportDto>) {
    return this.reports.people(user, query);
  }

  @Get('late')
  @ApiOperation({ summary: 'A line for each day on which somebody came late' })
  @ApiQuery({ type: ReportDto })
  @ApiResponse({ status: 200, type: DayLinesAnswerDto })
  @ApiResponse(WRONG)
  late(@CurrentUser() user: RequestUser, @Query(new NamedFields(ReportDto)) query: Checked<ReportDto>) {
    return this.reports.days(user, 'late', query);
  }

  @Get('absent')
  @ApiOperation({ summary: 'A line for each day on which somebody was absent, the whole day or half of it' })
  @ApiQuery({ type: ReportDto })
  @ApiResponse({ status: 200, type: DayLinesAnswerDto })
  @ApiResponse(WRONG)
  absent(@CurrentUser() user: RequestUser, @Query(new NamedFields(ReportDto)) query: Checked<ReportDto>) {
    return this.reports.days(user, 'absent', query);
  }

  /** A POST, because each file is written to the audit log. */
  @Post(':report/file')
  @HttpCode(200)
  // Downloading starts at Pro, as for every report; the report itself is on the page in every plan.
  @RequiresPlanFeature('report_export')
  @ApiOperation({ summary: 'A report as a CSV, Excel or PDF file. Each time is written to the audit log' })
  @ApiParam({ name: 'report', enum: REPORTS })
  @ApiBody({ type: ReportFileDto })
  @ApiProduces(...Object.values(TYPES))
  @ApiResponse({ status: 200, description: 'The file' })
  @ApiResponse(WRONG)
  async file(@CurrentUser() user: RequestUser, @Param(new NamedFields(ReportNameDto)) { report }: Checked<ReportNameDto>, @Body(new NamedFields(ReportFileDto)) dto: Checked<ReportFileDto>, @Res() res: Response) {
    const { name, type, content } = await this.reports.file(user, report, dto);
    res.set({ 'Content-Type': type, 'Content-Disposition': `attachment; filename="${name}"`, 'Cache-Control': 'no-store' });
    res.send(content);
  }
}
