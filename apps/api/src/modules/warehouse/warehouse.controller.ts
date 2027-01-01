import { Controller, Get, Query } from '@nestjs/common';
import { ApiBearerAuth, ApiTags } from '@nestjs/swagger';
import { CurrentUser } from '../../common/decorators/current-user.decorator';
import { RequireAnyPermission } from '../../common/decorators/require-any-permission.decorator';
import type { RequestUser } from '../../common/types/request-user';
import { WarehouseService } from './warehouse.service';
import { RequiresModule } from '../../common/config/requires-module.decorator';

@ApiTags('warehouse')
@ApiBearerAuth()
@RequiresModule('warehouse')
@Controller('warehouse')
export class WarehouseController {
  constructor(private readonly warehouse: WarehouseService) {}

  @RequireAnyPermission('report:view', 'stock:read')
  @Get('inventory')
  inventory(@CurrentUser() user: RequestUser, @Query('shop_id') shopId?: string) {
    return this.warehouse.inventory(user, { shop_id: shopId });
  }
}
