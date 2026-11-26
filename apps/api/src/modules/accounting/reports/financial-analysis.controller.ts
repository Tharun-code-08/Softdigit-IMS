import { Controller, Get, Query, Res } from '@nestjs/common';
import { ApiBearerAuth, ApiOperation, ApiPropertyOptional, ApiTags } from '@nestjs/swagger';
import { IsIn, IsOptional, IsUUID } from 'class-validator';
import type { Response } from 'express';
import { RequiresModule } from '../../../common/config/requires-module.decorator';
import { CurrentUser } from '../../../common/decorators/current-user.decorator';
import { RequirePermission } from '../../../common/decorators/require-permission.decorator';
import type { RequestUser } from '../../../common/types/request-user';
import { requireCompanyId } from '../../../common/utils/shop-scope';
import { ReportRangeDto } from './accounting-reports.controller';
import { type BranchStatementKind, type Dimension, FinancialAnalysisService } from './financial-analysis.service';
import type { GroupBy } from './gross-profit';
import { GrossProfitService } from './gross-profit.service';
import { RequiresPlanFeature } from '../../billing/decorators/requires-plan-feature.decorator';

export class ProfitabilityQueryDto extends ReportRangeDto {
  @ApiPropertyOptional({ enum: ['SHOP', 'COST_CENTER'], default: 'SHOP' })
  @IsOptional()
  @IsIn(['SHOP', 'COST_CENTER'])
  dimension?: Dimension;
}

export class BranchStatementQueryDto extends ReportRangeDto {
  @ApiPropertyOptional({ enum: ['PROFIT_AND_LOSS', 'BALANCE_SHEET'], default: 'PROFIT_AND_LOSS', description: 'The balance sheet is as at the end of the range' })
  @IsOptional()
  @IsIn(['PROFIT_AND_LOSS', 'BALANCE_SHEET'])
  statement?: BranchStatementKind;
}

export class GrossProfitQueryDto extends ReportRangeDto {
  @ApiPropertyOptional({ enum: ['INVOICE', 'PRODUCT', 'CUSTOMER', 'SHOP'], default: 'INVOICE' })
  @IsOptional()
  @IsIn(['INVOICE', 'PRODUCT', 'CUSTOMER', 'SHOP'])
  groupBy?: GroupBy;

  @ApiPropertyOptional({ description: 'One shop only' }) @IsOptional() @IsUUID() shopId?: string;
}

const sendCsv = (res: Response, file: { filename: string; content: string }) => {
  res.set({ 'Content-Type': 'text/csv; charset=utf-8', 'Content-Disposition': `attachment; filename="${file.filename}"` });
  res.send(file.content);
};

/** Financial ratios, profitability, statements by branch (8.1a) and gross profit (8.1b); all need accounting:report. */
@ApiTags('accounting')
@ApiBearerAuth()
@RequiresModule('accounting')
// Plus only. These are reports, so reading them is the feature.
@RequiresPlanFeature('accounting_advanced', { reads: true })
@Controller('accounting/reports')
export class FinancialAnalysisController {
  constructor(
    private readonly analysis: FinancialAnalysisService,
    private readonly grossProfit: GrossProfitService,
  ) {}

  @RequirePermission('accounting:report')
  @Get('gross-profit')
  @ApiOperation({ summary: 'Gross profit on sales by invoice, product, customer or shop: revenue before GST against what the goods cost' })
  grossProfitReport(@CurrentUser() user: RequestUser, @Query() query: GrossProfitQueryDto) {
    return this.grossProfit.report(requireCompanyId(user), query);
  }

  @RequirePermission('accounting:report')
  @Get('gross-profit/csv')
  @ApiOperation({ summary: 'Gross profit as CSV' })
  async grossProfitCsv(@CurrentUser() user: RequestUser, @Query() query: GrossProfitQueryDto, @Res() res: Response) {
    sendCsv(res, await this.grossProfit.csv(requireCompanyId(user), query));
  }

  @RequirePermission('accounting:report')
  @Get('financial-ratios')
  @ApiOperation({ summary: 'Liquidity, solvency, profitability and turnover ratios for each fiscal year in the range' })
  ratios(@CurrentUser() user: RequestUser, @Query() query: ReportRangeDto) {
    return this.analysis.ratios(requireCompanyId(user), query);
  }

  @RequirePermission('accounting:report')
  @Get('financial-ratios/csv')
  @ApiOperation({ summary: 'The financial ratios as CSV' })
  async ratiosCsv(@CurrentUser() user: RequestUser, @Query() query: ReportRangeDto, @Res() res: Response) {
    sendCsv(res, await this.analysis.ratiosCsv(requireCompanyId(user), query));
  }

  @RequirePermission('accounting:report')
  @Get('profitability')
  @ApiOperation({ summary: 'Income, gross and net profit by shop or cost center' })
  profitability(@CurrentUser() user: RequestUser, @Query() query: ProfitabilityQueryDto) {
    return this.analysis.profitability(requireCompanyId(user), query);
  }

  @RequirePermission('accounting:report')
  @Get('profitability/csv')
  @ApiOperation({ summary: 'Profitability as CSV' })
  async profitabilityCsv(@CurrentUser() user: RequestUser, @Query() query: ProfitabilityQueryDto, @Res() res: Response) {
    sendCsv(res, await this.analysis.profitabilityCsv(requireCompanyId(user), query));
  }

  @RequirePermission('accounting:report')
  @Get('branch-statements')
  @ApiOperation({ summary: 'The profit and loss or the balance sheet with a column for each shop' })
  branchStatement(@CurrentUser() user: RequestUser, @Query() query: BranchStatementQueryDto) {
    return this.analysis.branchStatement(requireCompanyId(user), query);
  }

  @RequirePermission('accounting:report')
  @Get('branch-statements/csv')
  @ApiOperation({ summary: 'The statement by shop as CSV' })
  async branchStatementCsv(@CurrentUser() user: RequestUser, @Query() query: BranchStatementQueryDto, @Res() res: Response) {
    sendCsv(res, await this.analysis.branchStatementCsv(requireCompanyId(user), query));
  }
}
