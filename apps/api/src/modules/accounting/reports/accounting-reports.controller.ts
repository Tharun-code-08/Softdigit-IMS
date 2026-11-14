import { Controller, Get, Query } from '@nestjs/common';
import { ApiBearerAuth, ApiOperation, ApiPropertyOptional, ApiTags, ApiProperty } from '@nestjs/swagger';
import { IsIn, IsISO8601, IsOptional, IsUUID } from 'class-validator';
import { CurrentUser } from '../../../common/decorators/current-user.decorator';
import { RequirePermission } from '../../../common/decorators/require-permission.decorator';
import { RequiresModule } from '../../../common/config/requires-module.decorator';
import type { RequestUser } from '../../../common/types/request-user';
import { requireCompanyId } from '../../../common/utils/shop-scope';
import { AccountingReportsService } from './accounting-reports.service';
import { FinancialStatementsService } from './financial-statements.service';
import { PERIODICITIES, type Periodicity } from './statement-builders';

export class ReportRangeDto {
  @ApiPropertyOptional({ example: '2026-04-01', description: 'Defaults to the start of the current fiscal year' })
  @IsOptional()
  @IsISO8601({ strict: true })
  from?: string;

  @ApiPropertyOptional({ example: '2027-03-31', description: 'Defaults to today' })
  @IsOptional()
  @IsISO8601({ strict: true })
  to?: string;
}

export class GeneralLedgerQueryDto extends ReportRangeDto {
  @ApiProperty()
  @IsUUID()
  accountId!: string;
}

export class BalanceSheetQueryDto extends ReportRangeDto {
  @ApiPropertyOptional({ enum: PERIODICITIES, default: 'YEARLY', description: 'One column per period; YEARLY is one column for the whole range' })
  @IsOptional()
  @IsIn(PERIODICITIES)
  periodicity?: Periodicity;
}

export class ProfitAndLossQueryDto extends BalanceSheetQueryDto {
  @ApiPropertyOptional({ description: 'Only lines for this shop' })
  @IsOptional()
  @IsUUID()
  shopId?: string;
}

@ApiTags('accounting')
@ApiBearerAuth()
@RequiresModule('accounting')
@Controller('accounting/reports')
export class AccountingReportsController {
  constructor(
    private readonly reports: AccountingReportsService,
    private readonly statements: FinancialStatementsService,
  ) {}

  @RequirePermission('accounting:report')
  @Get('profit-and-loss')
  @ApiOperation({ summary: 'Profit and loss: income and expenses by account group, per period' })
  profitAndLoss(@CurrentUser() user: RequestUser, @Query() query: ProfitAndLossQueryDto) {
    return this.statements.profitAndLoss(requireCompanyId(user), query);
  }

  @RequirePermission('accounting:report')
  @Get('balance-sheet')
  @ApiOperation({ summary: 'Balance sheet: assets, liabilities and equity at the end of each period' })
  balanceSheet(@CurrentUser() user: RequestUser, @Query() query: BalanceSheetQueryDto) {
    return this.statements.balanceSheet(requireCompanyId(user), query);
  }

  @RequirePermission('accounting:report')
  @Get('cash-flow')
  @ApiOperation({ summary: 'Cash flow (indirect method): operating, investing and financing activities' })
  cashFlow(@CurrentUser() user: RequestUser, @Query() query: ReportRangeDto) {
    return this.statements.cashFlow(requireCompanyId(user), query);
  }

  @RequirePermission('accounting:report')
  @Get('trial-balance')
  @ApiOperation({ summary: 'Trial balance: opening, period debits and credits, closing, per account' })
  trialBalance(@CurrentUser() user: RequestUser, @Query() query: ReportRangeDto) {
    return this.reports.trialBalance(requireCompanyId(user), query);
  }

  @RequirePermission('accounting:report')
  @Get('general-ledger')
  @ApiOperation({ summary: "General ledger: one account's lines with opening and running balance" })
  generalLedger(@CurrentUser() user: RequestUser, @Query() query: GeneralLedgerQueryDto) {
    return this.reports.generalLedger(requireCompanyId(user), query);
  }
}
