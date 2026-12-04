import { Controller, Get, Param, Query } from '@nestjs/common';
import { ApiBearerAuth, ApiTags } from '@nestjs/swagger';
import { CurrentUser } from '../../common/decorators/current-user.decorator';
import { RequirePermission } from '../../common/decorators/require-permission.decorator';
import type { RequestUser } from '../../common/types/request-user';
import { RequiresModule } from '../../common/config/requires-module.decorator';
import { StatementsService } from './statements.service';

@ApiTags('statements')
@ApiBearerAuth()
@RequiresModule('reports')
@Controller('statements')
export class StatementsController {
  constructor(private readonly statements: StatementsService) {}
  /** A customer statement lists its invoices and payments, so it also needs customer_payment:read (ASVS V8.2.1). */
  @Get('customers/:id') @RequirePermission('report:view', 'customer_payment:read') customer(@CurrentUser() user: RequestUser, @Param('id') id: string, @Query('shop_id') shopId?: string, @Query('date_from') from?: string, @Query('date_to') to?: string) { return this.statements.customer(user, id, { shopId, from, to }); }
  /** A supplier statement lists its bills and payments, so it also needs both supplier read permissions (ASVS V8.2.1). */
  @Get('suppliers/:id') @RequirePermission('report:view', 'supplier_bill:read', 'supplier_payment:read') supplier(@CurrentUser() user: RequestUser, @Param('id') id: string, @Query('shop_id') shopId?: string, @Query('date_from') from?: string, @Query('date_to') to?: string) { return this.statements.supplier(user, id, { shopId, from, to }); }
}
