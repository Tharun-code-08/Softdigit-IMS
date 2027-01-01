import { Body, Controller, Get, HttpCode, Param, ParseUUIDPipe, Post, Query, UseGuards } from '@nestjs/common';
import { ApiBearerAuth, ApiTags } from '@nestjs/swagger';
import { RequiresModule } from '../../../common/config/requires-module.decorator';
import { CurrentUser } from '../../../common/decorators/current-user.decorator';
import { RequirePermission } from '../../../common/decorators/require-permission.decorator';
import type { RequestUser } from '../../../common/types/request-user';
import { CrmFeature, CrmFeatureGuard } from '../setup/crm-feature.guard';
import { PutInSeriesDto, RetryRunDto, RunListDto, TestAutomationDto } from './automations.dto';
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

  /** Into a series, which staff start by hand. Needs the Series switch too, which the service checks. */
  @RequirePermission('crm_lead:write')
  @Post('leads/:id/series')
  @HttpCode(200)
  putIn(@CurrentUser() user: RequestUser, @Param('id', uuid) id: string, @Body() { key }: PutInSeriesDto) {
    return this.runs.putIn(user, id, key);
  }

  @RequirePermission('crm_config:write')
  @Get('automations/choices')
  choices(@CurrentUser() user: RequestUser) {
    return this.runs.choices(user);
  }

  /** What an automation, saved or not, would do for this lead. Nothing is written or sent. */
  @RequirePermission('crm_config:write')
  @Post('automations/test')
  @HttpCode(200)
  test(@CurrentUser() user: RequestUser, @Body() dto: TestAutomationDto) {
    return this.runs.test(user, dto.leadId, dto.automation);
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
