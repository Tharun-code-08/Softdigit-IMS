import { Body, Controller, Get, Param, ParseUUIDPipe, Patch, Post, Put } from '@nestjs/common';
import { ApiBearerAuth, ApiTags } from '@nestjs/swagger';
import { RequiresModule } from '../../common/config/requires-module.decorator';
import { CurrentUser } from '../../common/decorators/current-user.decorator';
import { RequirePermission } from '../../common/decorators/require-permission.decorator';
import type { RequestUser } from '../../common/types/request-user';
import { CreateUomDto, SaveProductUnitsDto, UpdateUomDto } from './dto/units.dto';
import { UnitsService } from './units.service';

const uuid = new ParseUUIDPipe();

/** B3.1: the company's units of measure. Reading needs product:read; changing them needs product:write. */
@ApiTags('units')
@ApiBearerAuth()
@RequiresModule('products')
@Controller('uoms')
export class UomsController {
  constructor(private readonly units: UnitsService) {}

  @RequirePermission('product:read')
  @Get()
  list(@CurrentUser() user: RequestUser) {
    return this.units.list(user);
  }

  @RequirePermission('product:write')
  @Post()
  create(@CurrentUser() user: RequestUser, @Body() dto: CreateUomDto) {
    return this.units.create(user, dto);
  }

  @RequirePermission('product:write')
  @Post('standard')
  addStandard(@CurrentUser() user: RequestUser) {
    return this.units.addStandard(user);
  }

  @RequirePermission('product:write')
  @Patch(':id')
  update(@CurrentUser() user: RequestUser, @Param('id', uuid) id: string, @Body() dto: UpdateUomDto) {
    return this.units.update(user, id, dto);
  }
}

/** B3.1: the other units a product is bought or sold in. */
@ApiTags('units')
@ApiBearerAuth()
@RequiresModule('products')
@Controller('products/:productId/units')
export class ProductUnitsController {
  constructor(private readonly units: UnitsService) {}

  @RequirePermission('product:read')
  @Get()
  list(@CurrentUser() user: RequestUser, @Param('productId', uuid) productId: string) {
    return this.units.productUnits(user, productId);
  }

  @RequirePermission('product:write')
  @Put()
  save(@CurrentUser() user: RequestUser, @Param('productId', uuid) productId: string, @Body() dto: SaveProductUnitsDto) {
    return this.units.saveProductUnits(user, productId, dto);
  }
}
