import { Controller, Get, Param, ParseUUIDPipe, Post, Query, Res } from '@nestjs/common';
import type { Response } from 'express';
import { ApiBearerAuth, ApiOperation, ApiTags } from '@nestjs/swagger';
import { CurrentUser } from '../../../common/decorators/current-user.decorator';
import { RequirePermission } from '../../../common/decorators/require-permission.decorator';
import { RequiresModule } from '../../../common/config/requires-module.decorator';
import type { RequestUser } from '../../../common/types/request-user';
import { requireCompanyId } from '../../../common/utils/shop-scope';
import { LedgerHealthService } from './ledger-health.service';
import { RequiresPlanFeature } from '../../billing/decorators/requires-plan-feature.decorator';

/** The ledger health check: recent runs need accounting:read; running it now needs accounting:close. */
@ApiTags('accounting')
@ApiBearerAuth()
@RequiresModule('accounting')
@Controller('accounting/health')
export class LedgerHealthController {
  constructor(private readonly health: LedgerHealthService) {}

  @RequirePermission('accounting:read')
  @Get()
  @ApiOperation({ summary: 'The latest ledger health runs, newest first (ten unless take says otherwise, at most 60)' })
  history(@CurrentUser() user: RequestUser, @Query('take') take?: string) {
    const n = Number(take);
    return this.health.history(requireCompanyId(user), Number.isInteger(n) && n > 0 ? n : 10);
  }

  @RequirePermission('accounting:read')
  @Get('missing-vouchers')
  @ApiOperation({ summary: 'Posted documents dated in the books that have no voucher' })
  missingVouchers(@CurrentUser() user: RequestUser) {
    return this.health.missingVouchers(requireCompanyId(user));
  }

  @RequirePermission('accounting:read')
  @Get(':id')
  @ApiOperation({ summary: 'One ledger health run, as recorded' })
  get(@CurrentUser() user: RequestUser, @Param('id', ParseUUIDPipe) id: string) {
    return this.health.get(requireCompanyId(user), id);
  }

  @RequirePermission('accounting:report')
  // Downloading a report starts at Pro; the trial reads it on screen.
  @RequiresPlanFeature('report_export', { reads: true })
  @Get(':id/csv')
  @ApiOperation({ summary: "A run's differences as CSV" })
  async csv(@CurrentUser() user: RequestUser, @Param('id', ParseUUIDPipe) id: string, @Res() res: Response) {
    const file = await this.health.csv(requireCompanyId(user), id);
    res.set({ 'Content-Type': 'text/csv; charset=utf-8', 'Content-Disposition': `attachment; filename="${file.filename}"` });
    res.send(file.content);
  }

  @RequirePermission('accounting:close')
  @Post('run')
  @ApiOperation({ summary: 'Run the ledger health check now' })
  run(@CurrentUser() user: RequestUser) {
    return this.health.run(requireCompanyId(user), 'MANUAL', user.id);
  }
}
