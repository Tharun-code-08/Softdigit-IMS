import { Controller, Get } from '@nestjs/common';
import { ApiBearerAuth, ApiTags } from '@nestjs/swagger';
import { CurrentUser } from '../../common/decorators/current-user.decorator';
import { RequirePermission } from '../../common/decorators/require-permission.decorator';
import type { RequestUser } from '../../common/types/request-user';
import { FinanceOverviewService } from './finance-overview.service';

/** Finance overview (apps plan S5): receivables, payables and books, each only when its module is usable. */
@ApiTags('finance')
@ApiBearerAuth()
@RequirePermission('shop:read')
@Controller('finance')
export class FinanceOverviewController {
  constructor(private readonly finance: FinanceOverviewService) {}

  @Get('overview')
  overview(@CurrentUser() user: RequestUser) {
    return this.finance.overview(user);
  }
}
