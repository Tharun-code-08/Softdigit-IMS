import { Body, Controller, Get, HttpCode, Post, Query, Res, UseGuards } from '@nestjs/common';
import { ApiBearerAuth, ApiBody, ApiOperation, ApiProduces, ApiQuery, ApiResponse, ApiTags } from '@nestjs/swagger';
import type { Response } from 'express';
import { HrPages, RequireHrCode } from '../../../common/auth/hr-door.guard';
import { RequiresModule } from '../../../common/config/requires-module.decorator';
import { CurrentUser } from '../../../common/decorators/current-user.decorator';
import { RequirePermission } from '../../../common/decorators/require-permission.decorator';
import { type TableFile, TYPES } from '../../../common/spreadsheets/table-file';
import type { RequestUser } from '../../../common/types/request-user';
import { RequiresPlanFeature } from '../../billing/decorators/requires-plan-feature.decorator';
import { NamedFields, type Checked } from '../../hr-setup/refusals';
import { PayrollSwitchGuard } from '../setup/payroll-switch.guard';
import { CostsAnswerDto, PayReportDto, PayReportFileDto, RegisterAnswerDto } from './pay-reports.dto';
import { PayReportsService } from './pay-reports.service';

const WRONG = { status: 400, description: 'details.field names the field that is wrong.' };
const FILE = { status: 200, description: 'The file' };

function send(res: Response, { name, type, content }: TableFile): void {
  res.set({ 'Content-Type': type, 'Content-Disposition': `attachment; filename="${name}"`, 'Cache-Control': 'no-store' });
  res.send(content);
}

/** For at most 12 months. A file needs a fresh code and stands in the HR history. */
@ApiTags('payroll')
@ApiBearerAuth()
@RequiresModule('employees')
@HrPages()
@UseGuards(PayrollSwitchGuard)
@RequirePermission('payroll:read')
@ApiResponse({ status: 403, description: 'PAYROLL_OFF: not switched on for the company. Or the right is missing. For a file also HR_CODE_REQUIRED.' })
@Controller('payroll/reports')
export class PayReportsController {
  constructor(private readonly reports: PayReportsService) {}

  @Get('salary-register')
  @ApiOperation({ summary: 'Every payslip of approved runs with an amount for each of its lines' })
  @ApiQuery({ type: PayReportDto })
  @ApiResponse({ status: 200, type: RegisterAnswerDto })
  @ApiResponse(WRONG)
  register(@CurrentUser() user: RequestUser, @Query(new NamedFields(PayReportDto)) query: Checked<PayReportDto>) {
    return this.reports.register(user, query);
  }

  @Get('cost-by-shop')
  @ApiOperation({ summary: 'What the pay of each shop costs, with what the company pays on top', description: 'A month of a person counts whole for the home shop at its end.' })
  @ApiQuery({ type: PayReportDto })
  @ApiResponse({ status: 200, type: CostsAnswerDto })
  @ApiResponse(WRONG)
  costs(@CurrentUser() user: RequestUser, @Query(new NamedFields(PayReportDto)) query: Checked<PayReportDto>) {
    return this.reports.costs(user, query);
  }

  /** A POST, because each file is written down. */
  @Post('salary-register/file')
  @HttpCode(200)
  // Downloading starts at Pro, as for every report; the report itself is on the page in every plan.
  @RequiresPlanFeature('report_export')
  @RequireHrCode()
  @ApiOperation({ summary: 'The salary register as an Excel or CSV file' })
  @ApiBody({ type: PayReportFileDto })
  @ApiProduces(TYPES.xlsx, TYPES.csv)
  @ApiResponse(FILE)
  @ApiResponse(WRONG)
  async registerFile(@CurrentUser() user: RequestUser, @Body(new NamedFields(PayReportFileDto)) dto: Checked<PayReportFileDto>, @Res() res: Response): Promise<void> {
    send(res, await this.reports.file(user, 'salary-register', dto));
  }

  @Post('cost-by-shop/file')
  @HttpCode(200)
  @RequiresPlanFeature('report_export')
  @RequireHrCode()
  @ApiOperation({ summary: 'The cost by shop as an Excel or CSV file' })
  @ApiBody({ type: PayReportFileDto })
  @ApiProduces(TYPES.xlsx, TYPES.csv)
  @ApiResponse(FILE)
  @ApiResponse(WRONG)
  async costsFile(@CurrentUser() user: RequestUser, @Body(new NamedFields(PayReportFileDto)) dto: Checked<PayReportFileDto>, @Res() res: Response): Promise<void> {
    send(res, await this.reports.file(user, 'cost-by-shop', dto));
  }
}
