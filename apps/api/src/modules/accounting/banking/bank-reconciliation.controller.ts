import { Body, Controller, Get, HttpCode, Param, ParseUUIDPipe, Post, Query, Res } from '@nestjs/common';
import { ApiBearerAuth, ApiOperation, ApiProperty, ApiPropertyOptional, ApiTags } from '@nestjs/swagger';
import { BankTransactionStatus } from '@prisma/client';
import { Type } from 'class-transformer';
import { ArrayMaxSize, ArrayMinSize, IsArray, IsBoolean, IsDateString, IsEnum, IsIn, IsInt, IsOptional, IsString, IsUUID, Max, MaxLength, Min } from 'class-validator';
import type { Response } from 'express';
import { RequiresModule } from '../../../common/config/requires-module.decorator';
import { CurrentUser } from '../../../common/decorators/current-user.decorator';
import { RequirePermission } from '../../../common/decorators/require-permission.decorator';
import type { RequestUser } from '../../../common/types/request-user';
import { requireCompanyId } from '../../../common/utils/shop-scope';
import { clearanceCsv } from './bank-clearance';
import { BankReconciliationService } from './bank-reconciliation.service';
import { BankRulesService } from './bank-rules.service';
import { RequiresPlanFeature } from '../../billing/decorators/requires-plan-feature.decorator';

export class ReconciliationLinesQueryDto {
  @ApiPropertyOptional({ enum: BankTransactionStatus }) @IsOptional() @IsEnum(BankTransactionStatus) status?: BankTransactionStatus;
  @ApiPropertyOptional({ example: '2026-11-01' }) @IsOptional() @IsDateString() from?: string;
  @ApiPropertyOptional({ example: '2026-11-30' }) @IsOptional() @IsDateString() to?: string;
  @ApiPropertyOptional() @IsOptional() @Type(() => Number) @IsInt() @Min(1) @Max(500) take?: number;
}

export class MatchPostingsDto {
  @ApiProperty({ type: [String], description: "Postings on the bank account's ledger" })
  @IsArray()
  @ArrayMinSize(1)
  @ArrayMaxSize(100)
  @IsUUID('all', { each: true })
  glEntryIds!: string[];
}

export class ClearPostingsDto extends MatchPostingsDto {
  @ApiProperty({ example: '2026-11-01', description: 'When the bank cleared them' })
  @IsDateString()
  clearedOn!: string;
}

export class IgnoreLineDto {
  @ApiProperty() @IsBoolean() ignored!: boolean;
}

export class RecordJournalDto {
  @ApiProperty({ description: 'The account on the other side (bank charges, interest received…)' }) @IsUUID() accountId!: string;
  @ApiPropertyOptional({ description: 'The shop, for income and expense accounts (defaults to the bank account’s)' }) @IsOptional() @IsUUID() shopId?: string;
  @ApiPropertyOptional() @IsOptional() @IsString() @MaxLength(1000) remarks?: string;
  @ApiPropertyOptional({ description: 'Who approves it, when the journal reaches the approval threshold' }) @IsOptional() @IsUUID() approverId?: string;
}

export class ClearanceQueryDto {
  @ApiPropertyOptional({ example: '2026-11-01', description: 'Defaults to the first of the month' }) @IsOptional() @IsDateString() from?: string;
  @ApiPropertyOptional({ example: '2026-11-30', description: 'Defaults to today' }) @IsOptional() @IsDateString() to?: string;
  @ApiPropertyOptional({ enum: ['ALL', 'CLEARED', 'UNCLEARED'] }) @IsOptional() @IsIn(['ALL', 'CLEARED', 'UNCLEARED']) status?: 'ALL' | 'CLEARED' | 'UNCLEARED';
}

export class StatementQueryDto {
  @ApiPropertyOptional({ example: '2026-11-30', description: 'Defaults to today' }) @IsOptional() @IsDateString() asOf?: string;
}

/** Bank reconciliation: reading needs accounting:read; matching and clearing, accounting:bank. */
@ApiTags('accounting')
@ApiBearerAuth()
@RequiresModule('accounting')
// Pro and Plus: the everyday accounting a trial does not include. Reads stay open after a downgrade.
@RequiresPlanFeature('accounting_standard')
@Controller('accounting/bank-reconciliation')
export class BankReconciliationController {
  constructor(
    private readonly reconciliation: BankReconciliationService,
    private readonly rules: BankRulesService,
  ) {}

  @RequirePermission('accounting:read')
  @Get('accounts/:id/lines')
  @ApiOperation({ summary: "A bank account's statement lines with what each is matched to, newest first" })
  lines(@CurrentUser() user: RequestUser, @Param('id', new ParseUUIDPipe()) id: string, @Query() query: ReconciliationLinesQueryDto) {
    return this.reconciliation.lines(requireCompanyId(user), id, query);
  }

  @RequirePermission('accounting:bank')
  @Post('accounts/:id/auto-match')
  @HttpCode(200)
  @ApiOperation({ summary: 'Match the lines that match beyond doubt (one posting of the amount and dates, or one named by reference), then run the bank rules on what is left' })
  autoMatch(@CurrentUser() user: RequestUser, @Param('id', new ParseUUIDPipe()) id: string) {
    return this.rules.autoReconcile(user, requireCompanyId(user), id);
  }

  @RequirePermission('accounting:report')
  @Get('accounts/:id/clearance')
  @ApiOperation({ summary: "Bank clearance summary: the ledger's postings in a period with when and how the bank cleared them" })
  clearance(@CurrentUser() user: RequestUser, @Param('id', new ParseUUIDPipe()) id: string, @Query() query: ClearanceQueryDto) {
    return this.reconciliation.clearance(requireCompanyId(user), id, query);
  }

  @RequirePermission('accounting:report')
  // Downloading a report starts at Pro; the trial reads it on screen.
  @RequiresPlanFeature('report_export', { reads: true })
  @Get('accounts/:id/clearance/csv')
  @ApiOperation({ summary: 'The bank clearance summary as CSV' })
  async clearanceCsv(@CurrentUser() user: RequestUser, @Param('id', new ParseUUIDPipe()) id: string, @Query() query: ClearanceQueryDto, @Res() res: Response) {
    const summary = await this.reconciliation.clearance(requireCompanyId(user), id, query);
    res.set({ 'Content-Type': 'text/csv; charset=utf-8', 'Content-Disposition': `attachment; filename="bank-clearance-${summary.period.from}-to-${summary.period.to}.csv"` });
    res.send(clearanceCsv(summary.rows));
  }

  @RequirePermission('accounting:read')
  @Get('accounts/:id/statement')
  @ApiOperation({ summary: 'The bank reconciliation statement on a date: ledger balance, postings not yet cleared, statement balance, what is left' })
  statement(@CurrentUser() user: RequestUser, @Param('id', new ParseUUIDPipe()) id: string, @Query() query: StatementQueryDto) {
    return this.reconciliation.statement(requireCompanyId(user), id, query.asOf);
  }

  @RequirePermission('accounting:bank')
  @Post('accounts/:id/clear')
  @HttpCode(200)
  @ApiOperation({ summary: 'Clear postings without a statement line (an opening balance, or postings from before statements were imported)' })
  clear(@CurrentUser() user: RequestUser, @Param('id', new ParseUUIDPipe()) id: string, @Body() dto: ClearPostingsDto) {
    return this.reconciliation.clear(user, requireCompanyId(user), id, dto);
  }

  @RequirePermission('accounting:read')
  @Get('accounts/:id/cleared')
  @ApiOperation({ summary: 'Postings cleared by hand (without a statement line), latest cleared first' })
  cleared(@CurrentUser() user: RequestUser, @Param('id', new ParseUUIDPipe()) id: string) {
    return this.reconciliation.clearedByHand(requireCompanyId(user), id);
  }

  @RequirePermission('accounting:bank')
  @Post('accounts/:id/unclear')
  @HttpCode(200)
  @ApiOperation({ summary: 'Take back postings cleared by hand' })
  unclear(@CurrentUser() user: RequestUser, @Param('id', new ParseUUIDPipe()) id: string, @Body() dto: MatchPostingsDto) {
    return this.reconciliation.unclear(user, requireCompanyId(user), id, dto);
  }

  @RequirePermission('accounting:read')
  @Get('lines/:transactionId/suggestions')
  @ApiOperation({ summary: 'Postings a statement line could be matched to, best first' })
  suggestions(@CurrentUser() user: RequestUser, @Param('transactionId', new ParseUUIDPipe()) transactionId: string) {
    return this.reconciliation.suggestions(requireCompanyId(user), transactionId);
  }

  @RequirePermission('accounting:bank')
  @Post('lines/:transactionId/match')
  @HttpCode(200)
  @ApiOperation({ summary: 'Match postings to a statement line (reconciled once they come to its amount)' })
  match(@CurrentUser() user: RequestUser, @Param('transactionId', new ParseUUIDPipe()) transactionId: string, @Body() dto: MatchPostingsDto) {
    return this.reconciliation.match(user, requireCompanyId(user), transactionId, dto.glEntryIds);
  }

  @RequirePermission('accounting:bank')
  @Post('lines/:transactionId/unmatch')
  @HttpCode(200)
  @ApiOperation({ summary: "Take a statement line's matches away" })
  unmatch(@CurrentUser() user: RequestUser, @Param('transactionId', new ParseUUIDPipe()) transactionId: string) {
    return this.reconciliation.unmatch(user, requireCompanyId(user), transactionId);
  }

  @RequirePermission('accounting:bank')
  @Post('lines/:transactionId/ignore')
  @HttpCode(200)
  @ApiOperation({ summary: 'Set a statement line aside, or bring it back' })
  ignore(@CurrentUser() user: RequestUser, @Param('transactionId', new ParseUUIDPipe()) transactionId: string, @Body() dto: IgnoreLineDto) {
    return this.reconciliation.setIgnored(user, requireCompanyId(user), transactionId, dto.ignored);
  }

  @RequirePermission('accounting:bank')
  @Post('lines/:transactionId/journal')
  @HttpCode(200)
  @ApiOperation({ summary: 'Record a bank-only line (charges, interest) as a bank journal and match it' })
  journal(@CurrentUser() user: RequestUser, @Param('transactionId', new ParseUUIDPipe()) transactionId: string, @Body() dto: RecordJournalDto) {
    return this.reconciliation.recordJournal(user, requireCompanyId(user), transactionId, dto);
  }
}
