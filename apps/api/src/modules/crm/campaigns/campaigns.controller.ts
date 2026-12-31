import { Body, Controller, Delete, Get, HttpCode, Param, ParseUUIDPipe, Patch, Post, Query, UseGuards } from '@nestjs/common';
import { ApiBearerAuth, ApiTags } from '@nestjs/swagger';
import { RequiresModule } from '../../../common/config/requires-module.decorator';
import { CurrentUser } from '../../../common/decorators/current-user.decorator';
import { RequirePermission } from '../../../common/decorators/require-permission.decorator';
import type { RequestUser } from '../../../common/types/request-user';
import { CrmFeature, CrmFeatureGuard } from '../setup/crm-feature.guard';
import { ApproveDto, CampaignDto, CountSegmentDto, SegmentDto, ShopDto } from './campaigns.dto';
import { CampaignsService } from './campaigns.service';
import { SegmentsService } from './segments.service';

const uuid = new ParseUUIDPipe();

/** Groups of customers and campaigns to them (#1098). Switched on per company; only for whoever manages the shop. */
@ApiTags('crm')
@ApiBearerAuth()
@RequiresModule('crm')
@UseGuards(CrmFeatureGuard)
@CrmFeature('campaigns')
@RequirePermission('crm_lead:manage')
@Controller('crm')
export class CampaignsController {
  constructor(
    private readonly segments: SegmentsService,
    private readonly campaigns: CampaignsService,
  ) {}

  @Get('segments')
  groups(@CurrentUser() user: RequestUser) {
    return this.segments.list(user);
  }

  @Get('segments/choices')
  choices(@CurrentUser() user: RequestUser, @Query() { shopId }: ShopDto) {
    return this.segments.choices(user, shopId);
  }

  @Post('segments/count')
  @HttpCode(200)
  count(@CurrentUser() user: RequestUser, @Body() dto: CountSegmentDto) {
    return this.segments.count(user, dto);
  }

  @Post('segments')
  addGroup(@CurrentUser() user: RequestUser, @Body() dto: SegmentDto) {
    return this.segments.create(user, dto);
  }

  @Patch('segments/:id')
  changeGroup(@CurrentUser() user: RequestUser, @Param('id', uuid) id: string, @Body() dto: SegmentDto) {
    return this.segments.change(user, id, dto);
  }

  @Delete('segments/:id')
  removeGroup(@CurrentUser() user: RequestUser, @Param('id', uuid) id: string) {
    return this.segments.remove(user, id);
  }

  @Get('campaigns')
  list(@CurrentUser() user: RequestUser) {
    return this.campaigns.list(user);
  }

  @Post('campaigns')
  add(@CurrentUser() user: RequestUser, @Body() dto: CampaignDto) {
    return this.campaigns.create(user, dto);
  }

  @Patch('campaigns/:id')
  change(@CurrentUser() user: RequestUser, @Param('id', uuid) id: string, @Body() dto: CampaignDto) {
    return this.campaigns.change(user, id, dto);
  }

  @Delete('campaigns/:id')
  remove(@CurrentUser() user: RequestUser, @Param('id', uuid) id: string) {
    return this.campaigns.remove(user, id);
  }

  @Get('campaigns/:id/preview')
  preview(@CurrentUser() user: RequestUser, @Param('id', uuid) id: string) {
    return this.campaigns.preview(user, id);
  }

  @Get('campaigns/:id/result')
  result(@CurrentUser() user: RequestUser, @Param('id', uuid) id: string) {
    return this.campaigns.result(user, id);
  }

  /** The service asks for `crm_config:write` too. */
  @Post('campaigns/:id/approve')
  @HttpCode(200)
  approve(@CurrentUser() user: RequestUser, @Param('id', uuid) id: string, @Body() dto: ApproveDto) {
    return this.campaigns.approve(user, id, dto);
  }

  @Post('campaigns/:id/stop')
  @HttpCode(200)
  stop(@CurrentUser() user: RequestUser, @Param('id', uuid) id: string) {
    return this.campaigns.stop(user, id);
  }

  @Post('campaigns/:id/restart')
  @HttpCode(200)
  restart(@CurrentUser() user: RequestUser, @Param('id', uuid) id: string) {
    return this.campaigns.restart(user, id);
  }
}
