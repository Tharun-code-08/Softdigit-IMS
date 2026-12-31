import { Body, Controller, Get, HttpCode, Param, ParseUUIDPipe, Post, Query, UseGuards } from '@nestjs/common';
import { ApiBearerAuth, ApiTags } from '@nestjs/swagger';
import { RequiresModule } from '../../../common/config/requires-module.decorator';
import { CurrentUser } from '../../../common/decorators/current-user.decorator';
import { RequirePermission } from '../../../common/decorators/require-permission.decorator';
import type { RequestUser } from '../../../common/types/request-user';
import { CrmFeature, CrmFeatureGuard } from '../setup/crm-feature.guard';
import { RetryRunDto, RunListDto } from './automations.dto';
import { AutomationRunsService } from './automation-runs.service';

const uuid = new ParseUUIDPipe();

/** What the automations did (#1095). A run is seen by whoever may see its lead. */
@ApiTags('crm')
@ApiBearerAuth()
@RequiresModule('crm')
@UseGuards(CrmFeatureGuard)
@CrmFeature('automations')
@Controller('crm')
export class AutomationsController {
  constructor(private readonly runs: AutomationRunsService) {}

  @RequirePermission('crm_lead:read')
  @Get('leads/:id/automation-runs')
  ofLead(@CurrentUser() user: RequestUser, @Param('id', uuid) id: string) {
    return this.runs.ofLead(user, id);
  }

  @RequirePermission('crm_lead:read')
  @Get('automation-runs')
  list(@CurrentUser() user: RequestUser, @Query() query: RunListDto) {
    return this.runs.list(user, query.state);
  }

  @RequirePermission('crm_lead:write')
  @Post('automation-runs/:id/stop')
  @HttpCode(200)
  stop(@CurrentUser() user: RequestUser, @Param('id', uuid) id: string) {
    return this.runs.stop(user, id);
  }

  @RequirePermission('crm_lead:write')
  @Post('automation-runs/:id/retry')
  @HttpCode(200)
  retry(@CurrentUser() user: RequestUser, @Param('id', uuid) id: string, @Body() dto: RetryRunDto) {
    return this.runs.retry(user, id, dto.sent === true);
  }
}
