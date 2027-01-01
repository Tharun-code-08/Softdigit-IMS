import { Body, Controller, Delete, Get, HttpCode, Param, ParseUUIDPipe, Post, Query, UseGuards } from '@nestjs/common';
import { ApiBearerAuth, ApiOperation, ApiTags } from '@nestjs/swagger';
import { RequiresModule } from '../../../common/config/requires-module.decorator';
import { CurrentUser } from '../../../common/decorators/current-user.decorator';
import { RequirePermission } from '../../../common/decorators/require-permission.decorator';
import type { RequestUser } from '../../../common/types/request-user';
import { BinService } from '../bin/bin.service';
import { CrmFeature, CrmFeatureGuard } from '../setup/crm-feature.guard';
import { BinPageDto, DeleteLeadDto, ManyDealsDto, ManyLeadsDto } from './batch.dto';
import { BatchService } from './batch.service';

const uuid = new ParseUUIDPipe();

/** One action on many records, and the Bin (#1171). Who may do what to which record is decided record by record, in the services. */
@ApiTags('crm')
@ApiBearerAuth()
@RequiresModule('crm')
@UseGuards(CrmFeatureGuard)
@Controller('crm')
export class BatchController {
  constructor(
    private readonly batch: BatchService,
    private readonly bin: BinService,
  ) {}

  @RequirePermission('crm_lead:write')
  @Post('leads/batch')
  @HttpCode(200)
  @ApiOperation({ summary: 'One action on up to 500 leads; answers how many were done, and why the others were not' })
  manyLeads(@CurrentUser() user: RequestUser, @Body() dto: ManyLeadsDto) {
    return this.batch.manyLeads(user, dto);
  }

  @RequirePermission('crm_lead:write')
  @CrmFeature('deals')
  @Post('deals/batch')
  @HttpCode(200)
  manyDeals(@CurrentUser() user: RequestUser, @Body() dto: ManyDealsDto) {
    return this.batch.manyDeals(user, dto);
  }

  @RequirePermission('crm_lead:manage')
  @Get('bin')
  @ApiOperation({ summary: 'Deleted leads or deals of the shops this person manages. Each is removed for good after 30 days' })
  list(@CurrentUser() user: RequestUser, @Query() { of, page, limit }: BinPageDto) {
    return this.bin.list(user, of ?? 'leads', page, limit);
  }

  @RequirePermission('crm_lead:manage')
  @Delete('leads/:id')
  @ApiOperation({ summary: 'Into the Bin. 409 HAS_DEALS when it has open deals and withDeals was not said' })
  deleteLead(@CurrentUser() user: RequestUser, @Param('id', uuid) id: string, @Query() { withDeals }: DeleteLeadDto) {
    return this.bin.deleteLead(user, id, withDeals === true);
  }

  @RequirePermission('crm_lead:manage')
  @Post('leads/:id/restore')
  @HttpCode(200)
  restoreLead(@CurrentUser() user: RequestUser, @Param('id', uuid) id: string) {
    return this.bin.restoreLead(user, id);
  }

  @RequirePermission('crm_lead:manage')
  @CrmFeature('deals')
  @Delete('deals/:id')
  deleteDeal(@CurrentUser() user: RequestUser, @Param('id', uuid) id: string) {
    return this.bin.deleteDeal(user, id);
  }

  @RequirePermission('crm_lead:manage')
  @CrmFeature('deals')
  @Post('deals/:id/restore')
  @HttpCode(200)
  restoreDeal(@CurrentUser() user: RequestUser, @Param('id', uuid) id: string) {
    return this.bin.restoreDeal(user, id);
  }
}
