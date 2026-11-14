import { Controller, Get, Post } from '@nestjs/common';
import { ApiBearerAuth, ApiOperation, ApiTags } from '@nestjs/swagger';
import { CurrentUser } from '../../../common/decorators/current-user.decorator';
import { RequirePermission } from '../../../common/decorators/require-permission.decorator';
import { RequiresModule } from '../../../common/config/requires-module.decorator';
import type { RequestUser } from '../../../common/types/request-user';
import { requireCompanyId } from '../../../common/utils/shop-scope';
import { LedgerHealthService } from './ledger-health.service';

/** The ledger health check: recent runs need accounting:read; running it now needs accounting:close. */
@ApiTags('accounting')
@ApiBearerAuth()
@RequiresModule('accounting')
@Controller('accounting/health')
export class LedgerHealthController {
  constructor(private readonly health: LedgerHealthService) {}

  @RequirePermission('accounting:read')
  @Get()
  @ApiOperation({ summary: 'The last ten ledger health runs, newest first' })
  history(@CurrentUser() user: RequestUser) {
    return this.health.history(requireCompanyId(user));
  }

  @RequirePermission('accounting:close')
  @Post('run')
  @ApiOperation({ summary: 'Run the ledger health check now' })
  run(@CurrentUser() user: RequestUser) {
    return this.health.run(requireCompanyId(user), 'MANUAL', user.id);
  }
}
