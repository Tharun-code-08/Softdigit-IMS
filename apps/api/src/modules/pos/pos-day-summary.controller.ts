import { Controller, Get, Query } from '@nestjs/common';
import { ApiBearerAuth, ApiOperation, ApiTags } from '@nestjs/swagger';
import { RequiresModule } from '../../common/config/requires-module.decorator';
import { CurrentUser } from '../../common/decorators/current-user.decorator';
import { RequirePermission } from '../../common/decorators/require-permission.decorator';
import type { RequestUser } from '../../common/types/request-user';
import { PosDaySummaryService } from './pos-day-summary.service';

/** B4c: a shop's day summary (sales, GST for B2C small supplies, money taken, shifts, store closing). A report: report:view. */
@ApiTags('pos')
@ApiBearerAuth()
@RequiresModule('invoices')
@Controller('pos/day-summary')
export class PosDaySummaryController {
  constructor(private readonly summaries: PosDaySummaryService) {}

  @RequirePermission('report:view')
  @Get()
  @ApiOperation({ summary: "A shop's day: sales, GST (B2C small), money taken by method, till shifts and store closing" })
  summary(@CurrentUser() user: RequestUser, @Query('shopId') shopId?: string, @Query('date') date?: string) {
    return this.summaries.summary(user, { shopId: shopId || undefined, date: date || undefined });
  }
}
