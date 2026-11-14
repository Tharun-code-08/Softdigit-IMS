import { Controller, Get, Query } from '@nestjs/common';
import { ApiBearerAuth, ApiOperation, ApiQuery, ApiTags } from '@nestjs/swagger';
import { CurrentUser } from '../../common/decorators/current-user.decorator';
import { RequirePermission } from '../../common/decorators/require-permission.decorator';
import type { RequestUser } from '../../common/types/request-user';
import { requireCompanyId } from '../../common/utils/shop-scope';
import { verifyShopInTenant } from '../../common/utils/shop-access';
import { PrismaService } from '../../prisma/prisma.service';
import { OpeningBalanceLedgerService } from './opening-balance-ledger.service';

@ApiTags('opening-balances')
@ApiBearerAuth()
@Controller('opening-balances')
export class OpeningBalancesController {
  constructor(
    private readonly ledger: OpeningBalanceLedgerService,
    private readonly prisma: PrismaService,
  ) {}

  @Get('summary')
  @RequirePermission('company:read')
  @ApiOperation({ summary: 'Opening balances by account, net of reversals, with journal totals' })
  @ApiQuery({ name: 'shopId', required: false })
  async summary(@CurrentUser() user: RequestUser, @Query('shopId') shopId?: string) {
    if (shopId) await verifyShopInTenant(this.prisma, user, shopId);
    return this.ledger.summary(requireCompanyId(user), shopId);
  }
}
