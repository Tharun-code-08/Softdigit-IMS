import { Body, Controller, HttpCode, Post, UseGuards } from '@nestjs/common';
import { ApiBearerAuth, ApiOperation, ApiTags } from '@nestjs/swagger';
import { RequiresModule } from '../../../common/config/requires-module.decorator';
import { CurrentUser } from '../../../common/decorators/current-user.decorator';
import { RequirePermission } from '../../../common/decorators/require-permission.decorator';
import type { RequestUser } from '../../../common/types/request-user';
import { CrmFeature, CrmFeatureGuard } from '../setup/crm-feature.guard';
import { MergeTwoDto } from './merge.dto';
import { MergeService } from './merge.service';

/** Two leads, or two deals, that are one (#1176). Only whoever manages their shop. */
@ApiTags('crm')
@ApiBearerAuth()
@RequiresModule('crm')
@UseGuards(CrmFeatureGuard)
@Controller('crm')
export class MergeController {
  constructor(private readonly merging: MergeService) {}

  @RequirePermission('crm_lead:manage')
  @Post('leads/merge')
  @HttpCode(200)
  @ApiOperation({ summary: 'Two leads of one person become one. 409 TWO_PEOPLE when they are of different people' })
  leads(@CurrentUser() user: RequestUser, @Body() dto: MergeTwoDto) {
    return this.merging.leads(user, dto);
  }

  @RequirePermission('crm_lead:manage')
  @CrmFeature('deals')
  @Post('deals/merge')
  @HttpCode(200)
  @ApiOperation({ summary: 'Two open deals of one customer become one. 409 TWO_PEOPLE when they are of different customers' })
  deals(@CurrentUser() user: RequestUser, @Body() dto: MergeTwoDto) {
    return this.merging.deals(user, dto);
  }
}
