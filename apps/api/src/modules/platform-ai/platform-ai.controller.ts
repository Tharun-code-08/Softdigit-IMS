import { Body, Controller, Get, HttpCode, Param, ParseUUIDPipe, Post, Put, Query, UseGuards } from '@nestjs/common';
import { ApiBearerAuth, ApiOperation, ApiTags } from '@nestjs/swagger';
import { Throttle } from '@nestjs/throttler';
import { CurrentUser } from '@/common/decorators/current-user.decorator';
import type { RequestUser } from '@/common/types/request-user';
import { PlatformAdminGuard } from '../platform/platform-admin.guard';
import { AiControlsDto, AiUsageQueryDto, FreeAnswerControlsDto, RetireAnswerDto, TenantAiControlDto } from './platform-ai.dto';
import { PlatformAnswersService } from './platform-answers.service';
import { PlatformAiService } from './platform-ai.service';

/**
 * AI Command Center (release 6): usage, cost and quality across tenants, budgets and alerts, the emergency stop,
 * provider failover and per-tenant AI controls. Reads are aggregates with no message text; every change takes a reason
 * and a request id and is audited.
 */
@ApiTags('platform')
@ApiBearerAuth()
@Controller('platform')
@UseGuards(PlatformAdminGuard)
@Throttle({ global: { ttl: 60_000, limit: 120 } })
export class PlatformAiController {
  constructor(
    private readonly ai: PlatformAiService,
    private readonly answers: PlatformAnswersService,
  ) {}

  @Get('ai-usage')
  @ApiOperation({ summary: 'AI requests, tokens, estimated cost, quality and budgets, by day, tenant, model, provider and purpose' })
  usage(@Query() q: AiUsageQueryDto) {
    return this.ai.report(q);
  }

  @Get('ai/free-answers/summary')
  @ApiOperation({ summary: 'Questions answered without a model call against paid ones, by kind and channel, with the estimated saving. Counts only' })
  freeAnswers(@Query() q: AiUsageQueryDto) {
    return this.ai.freeAnswers(q);
  }

  @Get('ai/answer-cache')
  @ApiOperation({ summary: 'Free answer controls, cache totals, and the answers shared with every workspace (their text holds nothing of one company)' })
  answerCache() {
    return this.answers.view();
  }

  @Put('ai/free-answers/controls')
  @Throttle({ global: { ttl: 60_000, limit: 20 } })
  @ApiOperation({ summary: 'Turn free answers, stored answers and sharing on or off' })
  setFreeAnswerControls(@CurrentUser() admin: RequestUser, @Body() dto: FreeAnswerControlsDto) {
    return this.answers.setControls(admin, dto);
  }

  @Post('ai/answer-cache/:id/retire')
  @HttpCode(200)
  @Throttle({ global: { ttl: 60_000, limit: 30 } })
  @ApiOperation({ summary: 'Stop serving one shared answer, for good' })
  retireAnswer(@CurrentUser() admin: RequestUser, @Param('id', ParseUUIDPipe) id: string, @Body() dto: RetireAnswerDto) {
    return this.answers.retire(admin, id, dto);
  }

  @Get('ai/controls')
  @ApiOperation({ summary: 'Platform AI controls, providers (names only), pricing table and tenant overrides' })
  controls() {
    return this.ai.controlsView();
  }

  @Put('ai/controls')
  @Throttle({ global: { ttl: 60_000, limit: 20 } })
  @ApiOperation({ summary: 'Replace the platform AI controls: emergency stop, budgets, reduced service cap, prefer backup' })
  setControls(@CurrentUser() admin: RequestUser, @Body() dto: AiControlsDto) {
    return this.ai.setControls(admin, dto);
  }

  @Get('ai/tenants/:companyId')
  @ApiOperation({ summary: "One tenant's platform AI setting and its use of a platform cap this month" })
  tenant(@Param('companyId', ParseUUIDPipe) companyId: string) {
    return this.ai.tenantView(companyId);
  }

  @Put('ai/tenants/:companyId')
  @Throttle({ global: { ttl: 60_000, limit: 20 } })
  @ApiOperation({ summary: "Pause, reduce or cap one tenant's AI assistant" })
  setTenant(@CurrentUser() admin: RequestUser, @Param('companyId', ParseUUIDPipe) companyId: string, @Body() dto: TenantAiControlDto) {
    return this.ai.setTenantControl(admin, companyId, dto);
  }

  @Post('ai/alerts/check')
  @Throttle({ global: { ttl: 60_000, limit: 10 } })
  @ApiOperation({ summary: 'Check the budgets now and raise any 70, 85 or 100 percent alert not sent this month' })
  checkAlerts() {
    return this.ai.checkAlerts();
  }
}
