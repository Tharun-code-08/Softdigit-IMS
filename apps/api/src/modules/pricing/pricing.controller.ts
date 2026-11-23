import { Body, Controller, Delete, Get, HttpCode, Param, ParseEnumPipe, ParseUUIDPipe, Patch, Post, Put, Query } from '@nestjs/common';
import { ApiBearerAuth, ApiOperation, ApiTags } from '@nestjs/swagger';
import { PriceListKind } from '@prisma/client';
import { RequiresModule } from '../../common/config/requires-module.decorator';
import { CurrentUser } from '../../common/decorators/current-user.decorator';
import { RequirePermission } from '../../common/decorators/require-permission.decorator';
import type { RequestUser } from '../../common/types/request-user';
import {
  CreatePriceListDto,
  CreatePricingRuleDto,
  ItemPriceDto,
  ReplaceItemPricesDto,
  ResolvePricesDto,
  UpdateItemPriceDto,
  UpdatePriceListDto,
  UpdatePricingRuleDto,
} from './dto/pricing.dto';
import { PricingService } from './pricing.service';

/** B2.1 pricing: reading needs product:read, changing needs product:write. */
@ApiTags('pricing')
@ApiBearerAuth()
@RequiresModule('pricing')
@Controller('pricing')
export class PricingController {
  constructor(private readonly pricing: PricingService) {}

  @RequirePermission('product:read')
  @Post('resolve')
  @HttpCode(200)
  @ApiOperation({ summary: 'Suggested unit rates for document lines: price lists, then pricing rules' })
  resolve(@CurrentUser() user: RequestUser, @Body() dto: ResolvePricesDto) {
    return this.pricing.priceLines(user, dto);
  }

  @RequirePermission('product:read')
  @Get('price-lists')
  listPriceLists(@CurrentUser() user: RequestUser, @Query('kind', new ParseEnumPipe(PriceListKind, { optional: true })) kind?: PriceListKind) {
    return this.pricing.listPriceLists(user, kind);
  }

  @RequirePermission('product:write')
  @Post('price-lists')
  createPriceList(@CurrentUser() user: RequestUser, @Body() dto: CreatePriceListDto) {
    return this.pricing.createPriceList(user, dto);
  }

  @RequirePermission('product:write')
  @Patch('price-lists/:id')
  updatePriceList(@CurrentUser() user: RequestUser, @Param('id', new ParseUUIDPipe()) id: string, @Body() dto: UpdatePriceListDto) {
    return this.pricing.updatePriceList(user, id, dto);
  }

  @RequirePermission('product:write')
  @Delete('price-lists/:id')
  removePriceList(@CurrentUser() user: RequestUser, @Param('id', new ParseUUIDPipe()) id: string) {
    return this.pricing.removePriceList(user, id);
  }

  @RequirePermission('product:read')
  @Get('price-lists/:id/items')
  listItems(@CurrentUser() user: RequestUser, @Param('id', new ParseUUIDPipe()) id: string) {
    return this.pricing.listItems(user, id);
  }

  @RequirePermission('product:write')
  @Post('price-lists/:id/items')
  createItem(@CurrentUser() user: RequestUser, @Param('id', new ParseUUIDPipe()) id: string, @Body() dto: ItemPriceDto) {
    return this.pricing.createItem(user, id, dto);
  }

  @RequirePermission('product:write')
  @Put('price-lists/:id/items')
  @ApiOperation({ summary: "Replace a price list's item prices (an import)" })
  replaceItems(@CurrentUser() user: RequestUser, @Param('id', new ParseUUIDPipe()) id: string, @Body() dto: ReplaceItemPricesDto) {
    return this.pricing.replaceItems(user, id, dto.items);
  }

  @RequirePermission('product:write')
  @Patch('items/:itemId')
  updateItem(@CurrentUser() user: RequestUser, @Param('itemId', new ParseUUIDPipe()) itemId: string, @Body() dto: UpdateItemPriceDto) {
    return this.pricing.updateItem(user, itemId, dto);
  }

  @RequirePermission('product:write')
  @Delete('items/:itemId')
  removeItem(@CurrentUser() user: RequestUser, @Param('itemId', new ParseUUIDPipe()) itemId: string) {
    return this.pricing.removeItem(user, itemId);
  }

  @RequirePermission('product:read')
  @Get('rules')
  listRules(@CurrentUser() user: RequestUser, @Query('kind', new ParseEnumPipe(PriceListKind, { optional: true })) kind?: PriceListKind) {
    return this.pricing.listRules(user, kind);
  }

  @RequirePermission('product:write')
  @Post('rules')
  createRule(@CurrentUser() user: RequestUser, @Body() dto: CreatePricingRuleDto) {
    return this.pricing.createRule(user, dto);
  }

  @RequirePermission('product:write')
  @Patch('rules/:id')
  updateRule(@CurrentUser() user: RequestUser, @Param('id', new ParseUUIDPipe()) id: string, @Body() dto: UpdatePricingRuleDto) {
    return this.pricing.updateRule(user, id, dto);
  }

  @RequirePermission('product:write')
  @Delete('rules/:id')
  removeRule(@CurrentUser() user: RequestUser, @Param('id', new ParseUUIDPipe()) id: string) {
    return this.pricing.removeRule(user, id);
  }
}
