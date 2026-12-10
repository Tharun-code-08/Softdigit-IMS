import { Body, Controller, Delete, Get, Param, ParseUUIDPipe, Post, Put, Query } from '@nestjs/common';
import { ApiBearerAuth, ApiTags } from '@nestjs/swagger';
import { RequiresModule } from '../../common/config/requires-module.decorator';
import { CurrentUser } from '../../common/decorators/current-user.decorator';
import { RequireAnyPermission } from '../../common/decorators/require-any-permission.decorator';
import { RequirePermission } from '../../common/decorators/require-permission.decorator';
import type { RequestUser } from '../../common/types/request-user';
import { CreateLandedCostDto, ListLandedCostsDto, UpdateLandedCostDto } from './dto/landed-cost.dto';
import { LandedCostService } from './landed-cost.service';

const uuid = new ParseUUIDPipe();

/**
 * B3.4a: landed cost vouchers. The page sits in the Accounting menu: read with goods_receipt:read; create, change, delete
 * and post with goods_receipt:create or accounting:post (accountants), as in the plan of 2026-12-10.
 */
@ApiTags('landed-costs')
@ApiBearerAuth()
@RequiresModule('goods-receipts')
@Controller('landed-costs')
export class LandedCostController {
  constructor(private readonly service: LandedCostService) {}

  @RequirePermission('goods_receipt:read')
  @Get()
  list(@CurrentUser() user: RequestUser, @Query() query: ListLandedCostsDto) {
    return this.service.list(user, query);
  }

  @RequirePermission('goods_receipt:read')
  @Get(':id')
  get(@CurrentUser() user: RequestUser, @Param('id', uuid) id: string) {
    return this.service.get(user, id);
  }

  @RequireAnyPermission('goods_receipt:create', 'accounting:post')
  @Post()
  create(@CurrentUser() user: RequestUser, @Body() dto: CreateLandedCostDto) {
    return this.service.create(user, dto);
  }

  @RequireAnyPermission('goods_receipt:create', 'accounting:post')
  @Put(':id')
  update(@CurrentUser() user: RequestUser, @Param('id', uuid) id: string, @Body() dto: UpdateLandedCostDto) {
    return this.service.update(user, id, dto);
  }

  @RequireAnyPermission('goods_receipt:create', 'accounting:post')
  @Delete(':id')
  remove(@CurrentUser() user: RequestUser, @Param('id', uuid) id: string) {
    return this.service.remove(user, id);
  }

  @RequireAnyPermission('goods_receipt:create', 'accounting:post')
  @Post(':id/post')
  post(@CurrentUser() user: RequestUser, @Param('id', uuid) id: string) {
    return this.service.post(user, id);
  }
}
