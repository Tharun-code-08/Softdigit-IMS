import { Body, Controller, Get, Param, Patch, Post, Query } from '@nestjs/common';
import { ApiBearerAuth, ApiTags } from '@nestjs/swagger';
import { CurrentUser } from '../../common/decorators/current-user.decorator';
import { RequirePermission } from '../../common/decorators/require-permission.decorator';
import type { RequestUser } from '../../common/types/request-user';
import { RequiresModule } from '../../common/config/requires-module.decorator';
import { CreateStocktakeDto, RejectStocktakeDto, UpdateStocktakeItemDto } from './dto/stocktake.dto';
import { StocktakeService } from './stocktake.service';

@ApiTags('stocktake')
@ApiBearerAuth()
@RequiresModule('warehouse')
@Controller('stocktakes')
export class StocktakeController {
  constructor(private readonly service: StocktakeService) {}

  @Post()
  @RequirePermission('shop:write')
  create(@CurrentUser() user: RequestUser, @Body() dto: CreateStocktakeDto) { return this.service.create(user, dto); }

  @Get()
  @RequirePermission('shop:read')
  list(@CurrentUser() user: RequestUser, @Query('shop_id') shopId?: string) { return this.service.list(user, shopId); }

  @Patch(':id/items/:itemId')
  @RequirePermission('shop:write')
  updateItem(@CurrentUser() user: RequestUser, @Param('id') id: string, @Param('itemId') itemId: string, @Body() dto: UpdateStocktakeItemDto) { return this.service.updateItem(user, id, itemId, dto); }

  @Post(':id/submit')
  @RequirePermission('shop:write')
  submit(@CurrentUser() user: RequestUser, @Param('id') id: string) { return this.service.submit(user, id); }

  @Post(':id/approve')
  @RequirePermission('shop:write')
  approve(@CurrentUser() user: RequestUser, @Param('id') id: string) { return this.service.approve(user, id); }

  @Post(':id/reject')
  @RequirePermission('shop:write')
  reject(@CurrentUser() user: RequestUser, @Param('id') id: string, @Body() dto: RejectStocktakeDto) { return this.service.reject(user, id, dto); }

  @Post(':id/post')
  @RequirePermission('shop:write')
  post(@CurrentUser() user: RequestUser, @Param('id') id: string) { return this.service.post(user, id); }
}
