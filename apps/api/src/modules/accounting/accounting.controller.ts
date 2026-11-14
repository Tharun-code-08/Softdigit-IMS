import { Controller, Get } from '@nestjs/common';
import { ApiBearerAuth, ApiOperation, ApiTags } from '@nestjs/swagger';
import { CurrentUser } from '../../common/decorators/current-user.decorator';
import { RequirePermission } from '../../common/decorators/require-permission.decorator';
import { RequiresModule } from '../../common/config/requires-module.decorator';
import type { RequestUser } from '../../common/types/request-user';
import { requireCompanyId } from '../../common/utils/shop-scope';
import { AccountingStatusService } from './core/accounting-status.service';

@ApiTags('accounting')
@ApiBearerAuth()
@RequiresModule('accounting')
@Controller('accounting')
export class AccountingController {
  constructor(private readonly statusService: AccountingStatusService) {}

  @RequirePermission('accounting:read')
  @Get('status')
  @ApiOperation({ summary: "Where the company's books stand, with its base currency and current fiscal year" })
  status(@CurrentUser() user: RequestUser) {
    return this.statusService.status(requireCompanyId(user));
  }
}
