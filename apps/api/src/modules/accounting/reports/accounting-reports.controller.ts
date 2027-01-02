import { Controller, Get, Query } from '@nestjs/common';
import { ApiBearerAuth, ApiOperation, ApiPropertyOptional, ApiTags, ApiProperty } from '@nestjs/swagger';
import { Type } from 'class-transformer';
import { IsBoolean, IsIn, IsInt, IsISO8601, IsOptional, IsString, IsUUID, Matches, Max, Min } from 'class-validator';
import { CurrentUser } from '../../../common/decorators/current-user.decorator';
import { RequirePermission } from '../../../common/decorators/require-permission.decorator';
import { QueryFlag } from '../../../common/dto/query-flag.decorator';
import { RequiresModule } from '../../../common/config/requires-module.decorator';
import type { RequestUser } from '../../../common/types/request-user';
import { requireCompanyId } from '../../../common/utils/shop-scope';
import { AccountingReportsService } from './accounting-reports.service';
import { FinancialStatementsService } from './financial-statements.service';
import { PERIODICITIES, type Periodicity } from './statement-builders';
import type { AgingBasis } from './aging-rules';
import { type AgingSide, PartyReportsService } from './party-reports.service';
import { RequiresPlanFeature } from '../../billing/decorators/requires-plan-feature.decorator';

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

/** Only ledger lines with one value of a dimension, or with none ('none') (slice 10.1a). Both or neither. */
export class DimensionRangeDto extends ReportRangeDto {
  @ApiPropertyOptional({ description: 'With dimensionValue: only lines with that value of this dimension' })
  @IsOptional()
  @IsUUID()
  dimensionId?: string;

  @ApiPropertyOptional({ description: "A value id of the dimension, or 'none' for lines with no value" })
  @IsOptional()
  @Matches(/^(none|[0-9a-fA-F]{8}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{12})$/, { message: "dimensionValue must be a value id or 'none'" })
  dimensionValue?: string;
}

export class TrialBalanceQueryDto extends DimensionRangeDto {
  @ApiPropertyOptional({ description: 'Also the cash and bank accounts that stand at zero and did not move in the period, once something was posted to them' })
  @IsOptional()
  @QueryFlag()
  @IsBoolean()
  cashAtZero?: boolean;
}

export class GeneralLedgerQueryDto extends DimensionRangeDto {
  @ApiProperty()
  @IsUUID()
  accountId!: string;

  @ApiPropertyOptional({ minimum: 1, maximum: 100, description: 'Asks for a page of this many lines, newest first, with `nextCursor`. Without `take` and `cursor` the lines come all at once, oldest first' })
  @IsOptional()
  @Type(() => Number)
  @IsInt()
  @Min(1)
  @Max(100)
  take?: number;

  @ApiPropertyOptional({ description: '`nextCursor` of the page before, asked for with the same account and dates' })
  @IsOptional()
  @IsUUID()
  cursor?: string;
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

  @ApiPropertyOptional({ description: 'With dimensionValue: only lines with that value of this dimension' })
  @IsOptional()
  @IsUUID()
  dimensionId?: string;

  @ApiPropertyOptional({ description: "A value id of the dimension, or 'none' for lines with no value" })
  @IsOptional()
  @Matches(/^(none|[0-9a-fA-F]{8}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{12})$/, { message: "dimensionValue must be a value id or 'none'" })
  dimensionValue?: string;
}

export class ProfitAndLossByDimensionQueryDto extends ReportRangeDto {
  @ApiProperty({ description: 'One column per value of this dimension' })
  @IsUUID()
  dimensionId!: string;

  @ApiPropertyOptional({ description: 'Only lines for this shop' })
  @IsOptional()
  @IsUUID()
  shopId?: string;
}

export class AgingQueryDto {
  @ApiProperty({ enum: ['RECEIVABLE', 'PAYABLE'] })
  @IsIn(['RECEIVABLE', 'PAYABLE'])
  side!: AgingSide;

  @ApiPropertyOptional({ enum: ['DUE_DATE', 'POSTING_DATE'], default: 'DUE_DATE' })
  @IsOptional()
  @IsIn(['DUE_DATE', 'POSTING_DATE'])
  basis?: AgingBasis;

  @ApiPropertyOptional({ example: '30,60,90,120', description: "Bucket boundaries in days; defaults to the company's" })
  @IsOptional()
  @IsString()
  @Matches(/^\d+(,\d+)*$/)
  buckets?: string;

  @ApiPropertyOptional()
  @IsOptional()
  @IsUUID()
  shopId?: string;

  @ApiPropertyOptional({ description: 'Only this customer or supplier' })
  @IsOptional()
  @IsUUID()
  partyId?: string;

  @ApiPropertyOptional({ description: 'Include each open document' })
  @IsOptional()
  @QueryFlag()
  @IsBoolean()
  detail?: boolean;
}

export class PartySummaryQueryDto extends ReportRangeDto {
  @ApiProperty({ enum: ['RECEIVABLE', 'PAYABLE'] })
  @IsIn(['RECEIVABLE', 'PAYABLE'])
  side!: AgingSide;

  @ApiPropertyOptional()
  @IsOptional()
  @IsUUID()
  shopId?: string;
}

export class PartyLedgerQueryDto extends ReportRangeDto {
  @ApiProperty({ enum: ['CUSTOMER', 'SUPPLIER'] })
  @IsIn(['CUSTOMER', 'SUPPLIER'])
  partyType!: 'CUSTOMER' | 'SUPPLIER';

  @ApiProperty()
  @IsUUID()
  partyId!: string;
}

@ApiTags('accounting')
@ApiBearerAuth()
@RequiresModule('accounting')
@Controller('accounting/reports')
export class AccountingReportsController {
  constructor(
    private readonly reports: AccountingReportsService,
    private readonly statements: FinancialStatementsService,
    private readonly parties: PartyReportsService,
  ) {}

  @RequirePermission('accounting:report')
  @Get('aging')
  @ApiOperation({ summary: 'Receivable or payable aging: open documents per party in age buckets, with unallocated credit' })
  aging(@CurrentUser() user: RequestUser, @Query() query: AgingQueryDto) {
    return this.parties.aging(requireCompanyId(user), query);
  }

  @RequirePermission('accounting:report')
  @Get('party-summary')
  @ApiOperation({ summary: 'Customer or supplier balances from the ledger: opening, charged, settled, closing' })
  partySummary(@CurrentUser() user: RequestUser, @Query() query: PartySummaryQueryDto) {
    return this.parties.partySummary(requireCompanyId(user), query);
  }

  @RequirePermission('accounting:report')
  @Get('party-ledger')
  @ApiOperation({ summary: "One customer's or supplier's ledger with a running balance" })
  partyLedger(@CurrentUser() user: RequestUser, @Query() query: PartyLedgerQueryDto) {
    return this.parties.partyLedger(requireCompanyId(user), query);
  }

  @RequirePermission('accounting:report')
  @Get('profit-and-loss')
  @ApiOperation({ summary: 'Profit and loss: income and expenses by account group, per period' })
  profitAndLoss(@CurrentUser() user: RequestUser, @Query() query: ProfitAndLossQueryDto) {
    return this.statements.profitAndLoss(requireCompanyId(user), query);
  }

  @RequirePermission('accounting:report')
  @Get('profit-and-loss-by-dimension')
  @ApiOperation({ summary: 'Profit and loss with one column per value of a dimension, one for no value, and the total' })
  profitAndLossByDimension(@CurrentUser() user: RequestUser, @Query() query: ProfitAndLossByDimensionQueryDto) {
    return this.statements.profitAndLossByDimension(requireCompanyId(user), query);
  }

  @RequirePermission('accounting:report')
  @Get('balance-sheet')
  @ApiOperation({ summary: 'Balance sheet: assets, liabilities and equity at the end of each period' })
  balanceSheet(@CurrentUser() user: RequestUser, @Query() query: BalanceSheetQueryDto) {
    return this.statements.balanceSheet(requireCompanyId(user), query);
  }

  @RequirePermission('accounting:report')
  // Pro and Plus: the cash flow statement is not part of the trial.
  @RequiresPlanFeature('accounting_standard', { reads: true })
  @Get('cash-flow')
  @ApiOperation({ summary: 'Cash flow (indirect method): operating, investing and financing activities' })
  cashFlow(@CurrentUser() user: RequestUser, @Query() query: ReportRangeDto) {
    return this.statements.cashFlow(requireCompanyId(user), query);
  }

  @RequirePermission('accounting:report')
  @Get('trial-balance')
  @ApiOperation({ summary: 'Trial balance: opening, period debits and credits, closing, per account' })
  trialBalance(@CurrentUser() user: RequestUser, @Query() query: TrialBalanceQueryDto) {
    return this.reports.trialBalance(requireCompanyId(user), query);
  }

  @RequirePermission('accounting:report')
  @Get('general-ledger')
  @ApiOperation({ summary: "General ledger: one account's lines with opening and running balance" })
  generalLedger(@CurrentUser() user: RequestUser, @Query() query: GeneralLedgerQueryDto) {
    const paged = query.take !== undefined || query.cursor !== undefined;
    return paged ? this.reports.generalLedgerPage(requireCompanyId(user), query) : this.reports.generalLedger(requireCompanyId(user), query);
  }
}
