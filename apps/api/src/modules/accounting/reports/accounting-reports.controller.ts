import { Controller, Get, Query } from '@nestjs/common';
import { ApiBearerAuth, ApiOperation, ApiPropertyOptional, ApiTags, ApiProperty } from '@nestjs/swagger';
import { IsISO8601, IsOptional, IsUUID } from 'class-validator';
import { CurrentUser } from '../../../common/decorators/current-user.decorator';
import { RequirePermission } from '../../../common/decorators/require-permission.decorator';
import { RequiresModule } from '../../../common/config/requires-module.decorator';
import type { RequestUser } from '../../../common/types/request-user';
import { requireCompanyId } from '../../../common/utils/shop-scope';
import { AccountingReportsService } from './accounting-reports.service';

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

@ApiTags('accounting')
@ApiBearerAuth()
@RequiresModule('accounting')
@Controller('accounting/reports')
export class AccountingReportsController {
  constructor(private readonly reports: AccountingReportsService) {}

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
