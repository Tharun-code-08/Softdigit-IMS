import { Body, Controller, Delete, Get, Param, ParseUUIDPipe, Post, Query } from '@nestjs/common';
import { ApiBearerAuth, ApiTags } from '@nestjs/swagger';
import { RequiresModule } from '../../common/config/requires-module.decorator';
import { CurrentUser } from '../../common/decorators/current-user.decorator';
import { RequirePermission } from '../../common/decorators/require-permission.decorator';
import type { RequestUser } from '../../common/types/request-user';
import { AddValuesDto, CreateAttributeDto, GenerateVariantsDto } from './dto/variants.dto';
import { VariantsService } from './variants.service';

const uuid = new ParseUUIDPipe();

/** B3.2: the attributes products vary by. Reading needs product:read; changing them needs product:write. */
@ApiTags('variants')
@ApiBearerAuth()
@RequiresModule('products')
@Controller('product-attributes')
export class ProductAttributesController {
  constructor(private readonly variants: VariantsService) {}

  @RequirePermission('product:read')
  @Get()
  list(@CurrentUser() user: RequestUser) {
    return this.variants.listAttributes(user);
  }

  @RequirePermission('product:write')
  @Post()
  create(@CurrentUser() user: RequestUser, @Body() dto: CreateAttributeDto) {
    return this.variants.createAttribute(user, dto);
  }

  @RequirePermission('product:write')
  @Post(':id/values')
  addValues(@CurrentUser() user: RequestUser, @Param('id', uuid) id: string, @Body() dto: AddValuesDto) {
    return this.variants.addValues(user, id, dto);
  }

  @RequirePermission('product:write')
  @Delete('values/:valueId')
  removeValue(@CurrentUser() user: RequestUser, @Param('valueId', uuid) valueId: string) {
    return this.variants.removeValue(user, valueId);
  }

  @RequirePermission('product:write')
  @Delete(':id')
  remove(@CurrentUser() user: RequestUser, @Param('id', uuid) id: string) {
    return this.variants.removeAttribute(user, id);
  }
}

/** B3.2: a template's variants, and the generator. */
@ApiTags('variants')
@ApiBearerAuth()
@RequiresModule('products')
@Controller('products/:productId/variants')
export class ProductVariantsController {
  constructor(private readonly variants: VariantsService) {}

  @RequirePermission('product:read')
  @Get()
  list(
    @CurrentUser() user: RequestUser,
    @Param('productId', uuid) productId: string,
    // B3.2b: each variant's stock in this shop (else across the person's shops).
    @Query('shop_id', new ParseUUIDPipe({ optional: true })) shopId?: string,
  ) {
    return this.variants.variants(user, productId, shopId);
  }

  @RequirePermission('product:write')
  @Post('generate')
  generate(@CurrentUser() user: RequestUser, @Param('productId', uuid) productId: string, @Body() dto: GenerateVariantsDto) {
    return this.variants.generate(user, productId, dto);
  }
}
