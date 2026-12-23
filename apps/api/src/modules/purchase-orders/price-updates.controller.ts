import { Controller, Get, Query } from '@nestjs/common';
import { ApiBearerAuth, ApiTags } from '@nestjs/swagger';
import { RequiresModule } from '../../common/config/requires-module.decorator';
import { CurrentUser } from '../../common/decorators/current-user.decorator';
import { RequirePermission } from '../../common/decorators/require-permission.decorator';
import type { RequestUser } from '../../common/types/request-user';
import { ListPriceUpdatesDto } from './dto/list-price-updates.dto';
import { PriceUpdatesService } from './price-updates.service';

@ApiTags('purchase-orders')
@ApiBearerAuth()
@RequiresModule('purchase-orders')
@Controller('price-updates')
export class PriceUpdatesController {
  constructor(private readonly service: PriceUpdatesService) {}

  @RequirePermission('purchase_order:read')
  @Get()
  list(@CurrentUser() user: RequestUser, @Query() query: ListPriceUpdatesDto) {
    return this.service.list(user, query);
  }
}
