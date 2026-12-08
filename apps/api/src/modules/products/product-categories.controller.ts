import { Body, Controller, Delete, Get, Param, ParseUUIDPipe, Patch, Post } from '@nestjs/common';
import { ApiBearerAuth, ApiOperation, ApiTags } from '@nestjs/swagger';
import { RequiresModule } from '../../common/config/requires-module.decorator';
import { CurrentUser } from '../../common/decorators/current-user.decorator';
import { RequirePermission } from '../../common/decorators/require-permission.decorator';
import type { RequestUser } from '../../common/types/request-user';
import { CreateProductCategoryDto, ImportProductCategoriesDto, UpdateProductCategoryDto } from './dto/product-category.dto';
import { ProductCategoriesService } from './product-categories.service';

const uuid = new ParseUUIDPipe();

/**
 * The company's product categories. Reading needs product:read; changing them product:write,
 * as the product form adds a category on the spot.
 */
@ApiTags('products')
@ApiBearerAuth()
@RequiresModule('products')
@Controller('product-categories')
export class ProductCategoriesController {
  constructor(private readonly categories: ProductCategoriesService) {}

  @RequirePermission('product:read')
  @Get()
  @ApiOperation({ summary: 'The company’s product categories, in order (the starter list the first time)' })
  list(@CurrentUser() user: RequestUser) {
    return this.categories.list(user);
  }

  @RequirePermission('product:write')
  @Post()
  create(@CurrentUser() user: RequestUser, @Body() dto: CreateProductCategoryDto) {
    return this.categories.create(user, dto);
  }

  @RequirePermission('product:write')
  @Post('import')
  @ApiOperation({ summary: 'Adds the categories whose names are not in the list yet (bringing over a list kept in a browser)' })
  import(@CurrentUser() user: RequestUser, @Body() dto: ImportProductCategoriesDto) {
    return this.categories.import(user, dto.categories);
  }

  @RequirePermission('product:write')
  @Patch(':id')
  update(@CurrentUser() user: RequestUser, @Param('id', uuid) id: string, @Body() dto: UpdateProductCategoryDto) {
    return this.categories.update(user, id, dto);
  }

  @RequirePermission('product:write')
  @Delete(':id')
  @ApiOperation({ summary: 'Stops offering the category for new products; products in it keep it' })
  remove(@CurrentUser() user: RequestUser, @Param('id', uuid) id: string) {
    return this.categories.remove(user, id);
  }
}
