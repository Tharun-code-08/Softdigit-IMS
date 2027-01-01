import { Body, Controller, Delete, Get, Param, ParseUUIDPipe, Patch, Post, Query } from '@nestjs/common';
import { ApiBearerAuth, ApiTags } from '@nestjs/swagger';
import { RequiresModule } from '../../common/config/requires-module.decorator';
import { RequiresPlanFeature } from '../billing/decorators/requires-plan-feature.decorator';
import { CurrentUser } from '../../common/decorators/current-user.decorator';
import { RequireAnyPermission } from '../../common/decorators/require-any-permission.decorator';
import { RequirePermission } from '../../common/decorators/require-permission.decorator';
import type { RequestUser } from '../../common/types/request-user';
import { CreatePosProfileDto, UpdatePosProfileDto } from './dto/pos-profile.dto';
import { PosProfilesService } from './pos-profiles.service';

const uuid = new ParseUUIDPipe();

/** B4a: till profiles. The till reads them with shop:read or pos:sell; setting them up needs shop:write. */
@ApiTags('pos')
@ApiBearerAuth()
@RequiresModule('invoices')
// The point of sale starts at Pro; reads stay open so a company that downgrades still sees its sales.
@RequiresPlanFeature('pos')
@Controller('pos/profiles')
export class PosProfilesController {
  constructor(private readonly profiles: PosProfilesService) {}

  @RequireAnyPermission('shop:read', 'pos:sell')
  @Get()
  list(@CurrentUser() user: RequestUser, @Query('shopId') shopId?: string) {
    return this.profiles.list(user, shopId || undefined);
  }

  @RequirePermission('shop:write')
  @Post()
  create(@CurrentUser() user: RequestUser, @Body() dto: CreatePosProfileDto) {
    return this.profiles.create(user, dto);
  }

  @RequirePermission('shop:write')
  @Patch(':id')
  update(@CurrentUser() user: RequestUser, @Param('id', uuid) id: string, @Body() dto: UpdatePosProfileDto) {
    return this.profiles.update(user, id, dto);
  }

  @RequirePermission('shop:write')
  @Delete(':id')
  remove(@CurrentUser() user: RequestUser, @Param('id', uuid) id: string) {
    return this.profiles.remove(user, id);
  }
}
