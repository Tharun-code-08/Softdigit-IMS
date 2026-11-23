import { Body, Controller, Delete, Get, Param, ParseUUIDPipe, Patch, Post } from '@nestjs/common';
import { ApiBearerAuth, ApiTags } from '@nestjs/swagger';
import { RequiresModule } from '../../common/config/requires-module.decorator';
import { CurrentUser } from '../../common/decorators/current-user.decorator';
import { RequirePermission } from '../../common/decorators/require-permission.decorator';
import type { RequestUser } from '../../common/types/request-user';
import { CrmGroupsService } from './crm-groups.service';
import { CreateDefaultableNodeDto, CreateSalesPersonDto, UpdateDefaultableNodeDto, UpdateSalesPersonDto } from './dto/crm-groups.dto';

const uuid = new ParseUUIDPipe();

/** B2.2: customer groups, territories and sales persons. Reading needs shop:read, changing shop:write (as customers). */
@ApiTags('crm')
@ApiBearerAuth()
@RequiresModule('crm-groups')
@Controller('crm')
export class CrmGroupsController {
  constructor(private readonly crm: CrmGroupsService) {}

  @RequirePermission('shop:read')
  @Get('customer-groups')
  listGroups(@CurrentUser() user: RequestUser) {
    return this.crm.list(user, 'customerGroup');
  }

  @RequirePermission('shop:write')
  @Post('customer-groups')
  createGroup(@CurrentUser() user: RequestUser, @Body() dto: CreateDefaultableNodeDto) {
    return this.crm.create(user, 'customerGroup', dto);
  }

  @RequirePermission('shop:write')
  @Patch('customer-groups/:id')
  updateGroup(@CurrentUser() user: RequestUser, @Param('id', uuid) id: string, @Body() dto: UpdateDefaultableNodeDto) {
    return this.crm.update(user, 'customerGroup', id, dto);
  }

  @RequirePermission('shop:write')
  @Delete('customer-groups/:id')
  removeGroup(@CurrentUser() user: RequestUser, @Param('id', uuid) id: string) {
    return this.crm.remove(user, 'customerGroup', id);
  }

  @RequirePermission('shop:read')
  @Get('territories')
  listTerritories(@CurrentUser() user: RequestUser) {
    return this.crm.list(user, 'territory');
  }

  @RequirePermission('shop:write')
  @Post('territories')
  createTerritory(@CurrentUser() user: RequestUser, @Body() dto: CreateDefaultableNodeDto) {
    return this.crm.create(user, 'territory', dto);
  }

  @RequirePermission('shop:write')
  @Patch('territories/:id')
  updateTerritory(@CurrentUser() user: RequestUser, @Param('id', uuid) id: string, @Body() dto: UpdateDefaultableNodeDto) {
    return this.crm.update(user, 'territory', id, dto);
  }

  @RequirePermission('shop:write')
  @Delete('territories/:id')
  removeTerritory(@CurrentUser() user: RequestUser, @Param('id', uuid) id: string) {
    return this.crm.remove(user, 'territory', id);
  }

  @RequirePermission('shop:read')
  @Get('sales-persons')
  listSalesPersons(@CurrentUser() user: RequestUser) {
    return this.crm.list(user, 'salesPerson');
  }

  @RequirePermission('shop:write')
  @Post('sales-persons')
  createSalesPerson(@CurrentUser() user: RequestUser, @Body() dto: CreateSalesPersonDto) {
    return this.crm.create(user, 'salesPerson', dto);
  }

  @RequirePermission('shop:write')
  @Patch('sales-persons/:id')
  updateSalesPerson(@CurrentUser() user: RequestUser, @Param('id', uuid) id: string, @Body() dto: UpdateSalesPersonDto) {
    return this.crm.update(user, 'salesPerson', id, dto);
  }

  @RequirePermission('shop:write')
  @Delete('sales-persons/:id')
  removeSalesPerson(@CurrentUser() user: RequestUser, @Param('id', uuid) id: string) {
    return this.crm.remove(user, 'salesPerson', id);
  }
}
