import { Controller, Get, Query, UseGuards } from '@nestjs/common';
import { ApiBearerAuth, ApiOperation, ApiTags } from '@nestjs/swagger';
import { RequiresModule } from '../../../common/config/requires-module.decorator';
import { CurrentUser } from '../../../common/decorators/current-user.decorator';
import { RequirePermission } from '../../../common/decorators/require-permission.decorator';
import type { RequestUser } from '../../../common/types/request-user';
import { ShopDto } from '../campaigns/campaigns.dto';
import { CrmFeature, CrmFeatureGuard } from '../setup/crm-feature.guard';
import { InsightsService } from './insights.service';

/** What the past of a shop suggests (#1098). Switched on per company; only for whoever manages the shop. */
@ApiTags('crm')
@ApiBearerAuth()
@RequiresModule('crm')
@UseGuards(CrmFeatureGuard)
@CrmFeature('insights')
@RequirePermission('crm_lead:manage')
@Controller('crm/insights')
export class InsightsController {
  constructor(private readonly insights: InsightsService) {}

  @Get()
  @ApiOperation({ summary: 'Estimates of one shop, each beside what really happened in the past' })
  of(@CurrentUser() user: RequestUser, @Query() { shopId }: ShopDto) {
    return this.insights.of(user, shopId);
  }
}
