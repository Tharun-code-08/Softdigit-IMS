import { Body, Controller, Get, HttpCode, Post, Query, Res, UseGuards } from '@nestjs/common';
import { ApiBearerAuth, ApiBody, ApiOperation, ApiProduces, ApiQuery, ApiResponse, ApiTags } from '@nestjs/swagger';
import type { Response } from 'express';
import { HrPages, RequireHrCode } from '../../common/auth/hr-door.guard';
import { RequiresModule } from '../../common/config/requires-module.decorator';
import { CurrentUser } from '../../common/decorators/current-user.decorator';
import { RequirePermission } from '../../common/decorators/require-permission.decorator';
import { TYPES } from '../../common/spreadsheets/table-file';
import type { RequestUser } from '../../common/types/request-user';
import { ReportDto, ReportFileDto } from '../attendance/reports.dto';
import { RequiresPlanFeature } from '../billing/decorators/requires-plan-feature.decorator';
import { HrPeopleGuard } from '../hr-setup/hr-people.guard';
import { NamedFields, type Checked } from '../hr-setup/refusals';
import { JOINERS_LEAVERS } from './joiners-leavers';
import { JoinersLeaversAnswerDto } from './joiners-leavers.dto';
import { JoinersLeaversService } from './joiners-leavers.service';

const WRONG = { status: 400, description: 'details.field names the field that is wrong.' };

/** For at most 92 days and with the same right as the reports about attendance. Unlike theirs, the file needs a fresh code and stands in the HR history. */
@ApiTags('employee-job')
@ApiBearerAuth()
@RequiresModule('employees')
@HrPages()
@UseGuards(HrPeopleGuard)
@RequirePermission('employee:write')
@ApiResponse({ status: 403, description: 'NOT_SWITCHED_ON, or the right is missing. With an HR role also: only the Owner and HR see this.' })
@Controller(`payroll/reports/${JOINERS_LEAVERS}`)
export class JoinersLeaversController {
  constructor(private readonly report: JoinersLeaversService) {}

  @Get()
  @ApiOperation({ summary: 'A line for each person who joined or left in the period, with the job of that day', description: 'shopId means the home shop on the day they joined or left. There is no pay in it.' })
  @ApiQuery({ type: ReportDto })
  @ApiResponse({ status: 200, type: JoinersLeaversAnswerDto })
  @ApiResponse(WRONG)
  list(@CurrentUser() user: RequestUser, @Query(new NamedFields(ReportDto)) query: Checked<ReportDto>) {
    return this.report.list(user, query);
  }

  /** A POST, because each file is written down. */
  @Post('file')
  @HttpCode(200)
  // Downloading starts at Pro, as for every report; the report itself is on the page in every plan.
  @RequiresPlanFeature('report_export')
  @RequireHrCode()
  @ApiOperation({ summary: 'The report as a CSV, Excel or PDF file. Each time is in the HR history and the audit log' })
  @ApiBody({ type: ReportFileDto })
  @ApiProduces(...Object.values(TYPES))
  @ApiResponse({ status: 200, description: 'The file' })
  @ApiResponse({ status: 403, description: 'As for the report. Also HR_CODE_REQUIRED: the code from the two-step verification has to be typed again. FORBIDDEN with an API key or in a support session.' })
  @ApiResponse(WRONG)
  async file(@CurrentUser() user: RequestUser, @Body(new NamedFields(ReportFileDto)) dto: Checked<ReportFileDto>, @Res() res: Response) {
    const { name, type, content } = await this.report.file(user, dto);
    res.set({ 'Content-Type': type, 'Content-Disposition': `attachment; filename="${name}"`, 'Cache-Control': 'no-store' });
    res.send(content);
  }
}
