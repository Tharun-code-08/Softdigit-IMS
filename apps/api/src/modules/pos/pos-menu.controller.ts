import { Body, Controller, Get, Param, ParseUUIDPipe, Put } from '@nestjs/common';
import { ApiBearerAuth, ApiOperation, ApiTags } from '@nestjs/swagger';
import { RequiresModule } from '../../common/config/requires-module.decorator';
import { RequiresPlanFeature } from '../billing/decorators/requires-plan-feature.decorator';
import { CurrentUser } from '../../common/decorators/current-user.decorator';
import { RequireAnyPermission } from '../../common/decorators/require-any-permission.decorator';
import { RequirePermission } from '../../common/decorators/require-permission.decorator';
import type { RequestUser } from '../../common/types/request-user';
import { SavePosMenuDto } from './dto/pos-menu.dto';
import { PosMenuService } from './pos-menu.service';

const uuid = new ParseUUIDPipe();

/** A branch's canteen menu. shop:write changes it, as on the till before; pos:sell only sells from it. */
@ApiTags('pos')
@ApiBearerAuth()
@RequiresModule('invoices')
// The point of sale starts at Pro; reads stay open so a company that downgrades still sees its sales.
@RequiresPlanFeature('pos')
@Controller('pos/menu')
export class PosMenuController {
  constructor(private readonly menus: PosMenuService) {}

  @RequireAnyPermission('shop:read', 'pos:sell')
  @Get(':shopId')
  @ApiOperation({ summary: "A branch's canteen menu; null when none was saved yet" })
  get(@CurrentUser() user: RequestUser, @Param('shopId', uuid) shopId: string) {
    return this.menus.get(user, shopId);
  }

  @RequirePermission('shop:write')
  @Put(':shopId')
  @ApiOperation({ summary: "Save a branch's canteen menu; refused (409) when it changed since the version named" })
  save(@CurrentUser() user: RequestUser, @Param('shopId', uuid) shopId: string, @Body() dto: SavePosMenuDto) {
    return this.menus.save(user, shopId, dto);
  }
}
