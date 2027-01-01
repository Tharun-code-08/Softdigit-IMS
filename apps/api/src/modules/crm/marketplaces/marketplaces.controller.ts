import { Body, Controller, Delete, Get, HttpCode, Param, ParseUUIDPipe, Post, Put, UseGuards } from '@nestjs/common';
import { ApiBearerAuth, ApiTags } from '@nestjs/swagger';
import { RequiresModule } from '../../../common/config/requires-module.decorator';
import { CurrentUser } from '../../../common/decorators/current-user.decorator';
import { RequirePermission } from '../../../common/decorators/require-permission.decorator';
import type { RequestUser } from '../../../common/types/request-user';
import { CrmFeature, CrmFeatureGuard } from '../setup/crm-feature.guard';
import { ConnectMarketplaceDto, MarketplaceKeysDto, PauseMarketplaceDto } from './marketplaces.dto';
import { MarketplacesService } from './marketplaces.service';

const uuid = new ParseUUIDPipe();

/** The shop's accounts at IndiaMART, TradeIndia and JustDial, whose enquiries become leads (#1174). */
@ApiTags('crm')
@ApiBearerAuth()
@RequiresModule('crm')
@UseGuards(CrmFeatureGuard)
@CrmFeature('marketplaces')
@Controller('crm/marketplaces')
export class MarketplacesController {
  constructor(private readonly marketplaces: MarketplacesService) {}

  @RequirePermission('crm_config:write')
  @Get()
  list(@CurrentUser() user: RequestUser) {
    return this.marketplaces.list(user);
  }

  @RequirePermission('crm_config:write')
  @Post()
  connect(@CurrentUser() user: RequestUser, @Body() dto: ConnectMarketplaceDto) {
    return this.marketplaces.connect(user, dto);
  }

  @RequirePermission('crm_config:write')
  @Put(':id/keys')
  saveKeys(@CurrentUser() user: RequestUser, @Param('id', uuid) id: string, @Body() dto: MarketplaceKeysDto) {
    return this.marketplaces.saveKeys(user, id, dto.keys);
  }

  @RequirePermission('crm_config:write')
  @Delete(':id/keys')
  removeKeys(@CurrentUser() user: RequestUser, @Param('id', uuid) id: string) {
    return this.marketplaces.removeKeys(user, id);
  }

  @RequirePermission('crm_config:write')
  @Post(':id/address')
  @HttpCode(200)
  newAddress(@CurrentUser() user: RequestUser, @Param('id', uuid) id: string) {
    return this.marketplaces.newAddress(user, id);
  }

  @RequirePermission('crm_config:write')
  @Put(':id')
  pause(@CurrentUser() user: RequestUser, @Param('id', uuid) id: string, @Body() dto: PauseMarketplaceDto) {
    return this.marketplaces.pause(user, id, dto.active);
  }

  @RequirePermission('crm_config:write')
  @Delete(':id')
  remove(@CurrentUser() user: RequestUser, @Param('id', uuid) id: string) {
    return this.marketplaces.remove(user, id);
  }
}
