import { Body, Controller, Delete, Get, Param, ParseUUIDPipe, Patch, Post, Query, Res } from '@nestjs/common';
import { ApiBearerAuth, ApiOperation, ApiTags } from '@nestjs/swagger';
import type { Response } from 'express';
import { RequiresModule } from '../../../common/config/requires-module.decorator';
import { CurrentUser } from '../../../common/decorators/current-user.decorator';
import { RequirePermission } from '../../../common/decorators/require-permission.decorator';
import type { RequestUser } from '../../../common/types/request-user';
import { requireCompanyId } from '../../../common/utils/shop-scope';
import { RecordShareEntryDto, ReverseShareEntryDto, SaveShareholderDto, SaveShareTypeDto, ShareBalanceQueryDto, ShareLedgerQueryDto } from './dto/share-register.dto';
import { ShareRegisterService } from './share-register.service';
import { RequiresPlanFeature } from '../../billing/decorators/requires-plan-feature.decorator';

/**
 * The share register (accounting roadmap 7.3): reading needs accounting:read, the CSVs accounting:report, and every
 * change (classes, shareholders, entries, reversals) accounting:close.
 */
@ApiTags('accounting')
@ApiBearerAuth()
@RequiresModule('accounting')
// Advanced accounting: Starter and Growth. Reads stay open after a downgrade.
@RequiresPlanFeature('accounting_advanced')
@Controller('accounting')
export class ShareRegisterController {
  constructor(private readonly shares: ShareRegisterService) {}

  @RequirePermission('accounting:read')
  @Get('share-types')
  @ApiOperation({ summary: 'The classes of share, with what is in issue against what is authorised' })
  listTypes(@CurrentUser() user: RequestUser) {
    return this.shares.listTypes(requireCompanyId(user));
  }

  @RequirePermission('accounting:close')
  @Post('share-types')
  @ApiOperation({ summary: 'Adds a class of share' })
  createType(@CurrentUser() user: RequestUser, @Body() dto: SaveShareTypeDto) {
    return this.shares.createType(user, requireCompanyId(user), dto);
  }

  @RequirePermission('accounting:close')
  @Patch('share-types/:id')
  @ApiOperation({ summary: 'Changes a class of share (its face value only while none are in the register)' })
  updateType(@CurrentUser() user: RequestUser, @Param('id', ParseUUIDPipe) id: string, @Body() dto: SaveShareTypeDto) {
    return this.shares.updateType(user, requireCompanyId(user), id, dto);
  }

  @RequirePermission('accounting:close')
  @Delete('share-types/:id')
  @ApiOperation({ summary: 'Deletes a class with no shares in the register' })
  removeType(@CurrentUser() user: RequestUser, @Param('id', ParseUUIDPipe) id: string) {
    return this.shares.removeType(user, requireCompanyId(user), id);
  }

  @RequirePermission('accounting:read')
  @Get('shareholders')
  @ApiOperation({ summary: 'The register of members: each shareholder with what they hold now' })
  listShareholders(@CurrentUser() user: RequestUser) {
    return this.shares.listShareholders(requireCompanyId(user));
  }

  @RequirePermission('accounting:close')
  @Post('shareholders')
  @ApiOperation({ summary: 'Adds a shareholder (the next free folio when none is given)' })
  createShareholder(@CurrentUser() user: RequestUser, @Body() dto: SaveShareholderDto) {
    return this.shares.createShareholder(user, requireCompanyId(user), dto);
  }

  @RequirePermission('accounting:close')
  @Patch('shareholders/:id')
  @ApiOperation({ summary: 'Changes a shareholder' })
  updateShareholder(@CurrentUser() user: RequestUser, @Param('id', ParseUUIDPipe) id: string, @Body() dto: SaveShareholderDto) {
    return this.shares.updateShareholder(user, requireCompanyId(user), id, dto);
  }

  @RequirePermission('accounting:close')
  @Delete('shareholders/:id')
  @ApiOperation({ summary: 'Deletes a shareholder who was never in the register' })
  removeShareholder(@CurrentUser() user: RequestUser, @Param('id', ParseUUIDPipe) id: string) {
    return this.shares.removeShareholder(user, requireCompanyId(user), id);
  }

  @RequirePermission('accounting:read')
  @Get('share-transfers')
  @ApiOperation({ summary: 'The share ledger: issues, transfers and buy-backs, latest first' })
  ledger(@CurrentUser() user: RequestUser, @Query() query: ShareLedgerQueryDto) {
    return this.shares.ledgerRows(requireCompanyId(user), query);
  }

  @RequirePermission('accounting:report')
  // Downloading a report starts at Pro; the trial reads it on screen.
  @RequiresPlanFeature('report_export', { reads: true })
  @Get('share-transfers/csv')
  @ApiOperation({ summary: 'The share ledger as CSV' })
  async ledgerCsv(@CurrentUser() user: RequestUser, @Query() query: ShareLedgerQueryDto, @Res() res: Response) {
    const file = await this.shares.ledgerCsv(requireCompanyId(user), query);
    res.set({ 'Content-Type': 'text/csv; charset=utf-8', 'Content-Disposition': `attachment; filename="${file.filename}"` });
    res.send(file.content);
  }

  @RequirePermission('accounting:close')
  @Post('share-transfers')
  @ApiOperation({ summary: 'Enters an issue, a transfer or a buy-back; an issue can be posted to the books with its money' })
  record(@CurrentUser() user: RequestUser, @Body() dto: RecordShareEntryDto) {
    return this.shares.record(user, requireCompanyId(user), dto);
  }

  @RequirePermission('accounting:close')
  @Post('share-transfers/:id/reverse')
  @ApiOperation({ summary: 'Undoes an entry with one going the other way (entries are never edited or deleted)' })
  reverse(@CurrentUser() user: RequestUser, @Param('id', ParseUUIDPipe) id: string, @Body() dto: ReverseShareEntryDto) {
    return this.shares.reverse(user, requireCompanyId(user), id, dto.reason);
  }

  @RequirePermission('accounting:read')
  @Get('share-balance')
  @ApiOperation({ summary: 'Who holds what at the end of a day, and each class against its authorised shares' })
  balance(@CurrentUser() user: RequestUser, @Query() query: ShareBalanceQueryDto) {
    return this.shares.balance(requireCompanyId(user), query.asOf);
  }

  @RequirePermission('accounting:report')
  // Downloading a report starts at Pro; the trial reads it on screen.
  @RequiresPlanFeature('report_export', { reads: true })
  @Get('share-balance/csv')
  @ApiOperation({ summary: 'The share balance as CSV' })
  async balanceCsv(@CurrentUser() user: RequestUser, @Query() query: ShareBalanceQueryDto, @Res() res: Response) {
    const file = await this.shares.balanceCsv(requireCompanyId(user), query.asOf);
    res.set({ 'Content-Type': 'text/csv; charset=utf-8', 'Content-Disposition': `attachment; filename="${file.filename}"` });
    res.send(file.content);
  }
}
