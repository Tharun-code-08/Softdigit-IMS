import { RequireStepUp } from '../../common/auth/step-up';
import { Body, Controller, Get, Param, Post, Query } from '@nestjs/common';
import { ApiBearerAuth, ApiTags } from '@nestjs/swagger';
import { CurrentUser } from '../../common/decorators/current-user.decorator';
import { RequirePermission } from '../../common/decorators/require-permission.decorator';
import type { RequestUser } from '../../common/types/request-user';
import { RequiresModule } from '../../common/config/requires-module.decorator';
import { CreateClosingDto, RejectClosingDto, SubmitClosingDto } from './dto/store-closing.dto';
import { StoreClosingService } from './store-closing.service';
import { SaveKey } from '../../common/decorators/save-key.decorator';

@ApiTags('store-closing')
@ApiBearerAuth()
@RequiresModule('payments')
@Controller('store-closings')
export class StoreClosingController {
  constructor(private readonly service: StoreClosingService) {}
  @Post() @RequirePermission('shop:write') create(@CurrentUser() user: RequestUser, @Body() dto: CreateClosingDto, @SaveKey() idempotencyKey?: string) { return this.service.create(user, dto, idempotencyKey); }
  @Get() @RequirePermission('shop:read') list(@CurrentUser() user: RequestUser, @Query('shop_id') shopId?: string) { return this.service.list(user, shopId); }
  @Post(':id/submit') @RequirePermission('shop:write') submit(@CurrentUser() user: RequestUser, @Param('id') id: string, @Body() dto: SubmitClosingDto) { return this.service.submit(user, id, dto); }
  @Post(':id/approve') @RequirePermission('shop:write') @RequireStepUp() approve(@CurrentUser() user: RequestUser, @Param('id') id: string) { return this.service.approve(user, id); }
  @Post(':id/reject') @RequirePermission('shop:write') reject(@CurrentUser() user: RequestUser, @Param('id') id: string, @Body() dto: RejectClosingDto) { return this.service.reject(user, id, dto); }
  @Post(':id/complete') @RequirePermission('shop:write') @RequireStepUp() complete(@CurrentUser() user: RequestUser, @Param('id') id: string) { return this.service.complete(user, id); }
}
