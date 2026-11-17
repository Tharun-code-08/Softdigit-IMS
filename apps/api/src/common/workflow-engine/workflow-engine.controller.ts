import { BadRequestException, Body, Controller, Delete, ForbiddenException, Get, Param, Patch, Post, Query, UseGuards } from '@nestjs/common';
import { RequirePermission } from '../decorators/require-permission.decorator';
import { ApiBearerAuth, ApiOperation, ApiTags } from '@nestjs/swagger';
import { JwtAuthGuard } from '@/common/guards/jwt-auth.guard';
import { RolesGuard } from '@/common/guards/roles.guard';
import { CurrentUser } from '@/common/decorators/current-user.decorator';
import type { RequestUser } from '@/common/types/request-user';
import { AnalyticsRange, AnalyticsService } from './analytics/analytics.service';
import { TimelineService } from './analytics/timeline.service';
import { SimulationScenario, SimulationService } from './ops/simulation.service';
import { FeatureFlagsService, TENANT_WRITABLE_FEATURES, WorkflowFeature } from './ops/feature-flags.service';
import { parseEnabled, ParseWorkflowFeaturePipe } from './ops/feature-flag.pipe';
import { WorkflowRegistryService } from './graph/workflow-registry.service';
import { WorkflowGraphDef } from './graph/graph-types';
import { PredictiveService } from './predictive/predictive.service';
import { OptimizerService } from './optimizer/optimizer.service';
import { AssistantService } from './assistant/assistant.service';
import { AssistantTone } from './assistant/assistant-core';
import { PolicyService, PolicyInput } from './policy/policy.service';
import { policyVocabulary } from './policy/policy-vocabulary';

/**
 * Read + admin surface for the Workflow & Automation Engine (Plan §12 dashboards,
 * §10 simulation/feature-flags, §5/§6 workflow publishing). JWT-guarded and
 * tenant-scoped: every handler reads companyId from the authenticated user.
 * Read endpoints are open to any authenticated user; mutating endpoints
 * (publish, policy CRUD, feature flags, assistant proposals/approvals) require
 * OWNER/ADMIN via {@link RolesGuard}.
 */
function parseDateParam(value: string | undefined, name: string): Date | undefined {
  if (!value) return undefined;
  const date = new Date(value);
  if (Number.isNaN(date.getTime())) throw new BadRequestException(`Invalid date for ${name}`);
  return date;
}

@ApiTags('Workflow Engine')
@ApiBearerAuth()
@UseGuards(JwtAuthGuard, RolesGuard)
// Analytics, predictions, timelines and policies expose company-wide
// receivables data, so reading needs settings:read and every change settings:write
// (apps plan S8b; only OWNER and ADMIN hold them by default).
@RequirePermission('settings:read')
@Controller('workflow-engine')
export class WorkflowEngineController {
  constructor(
    private readonly analytics: AnalyticsService,
    private readonly timeline: TimelineService,
    private readonly simulation: SimulationService,
    private readonly features: FeatureFlagsService,
    private readonly registry: WorkflowRegistryService,
    private readonly predictive: PredictiveService,
    private readonly optimizer: OptimizerService,
    private readonly assistant: AssistantService,
    private readonly policies: PolicyService,
  ) {}

  private range(from?: string, to?: string): AnalyticsRange {
    return { from: parseDateParam(from, 'from'), to: parseDateParam(to, 'to') };
  }

  @Get('analytics/delivery-funnel')
  @ApiOperation({ summary: 'Delivery funnel counts by state' })
  deliveryFunnel(@CurrentUser() user: RequestUser, @Query('from') from?: string, @Query('to') to?: string) {
    return this.analytics.deliveryFunnel(user.companyId!, this.range(from, to));
  }

  @Get('analytics/channels')
  @ApiOperation({ summary: 'Delivery counts by channel' })
  channels(@CurrentUser() user: RequestUser, @Query('from') from?: string, @Query('to') to?: string) {
    return this.analytics.channelSuccess(user.companyId!, this.range(from, to));
  }

  @Get('analytics/engagement')
  @ApiOperation({ summary: 'Sent → read → replied → paid funnel with rates' })
  engagement(@CurrentUser() user: RequestUser, @Query('from') from?: string, @Query('to') to?: string) {
    return this.analytics.engagementSummary(user.companyId!, this.range(from, to));
  }

  @Get('analytics/ai-accuracy')
  @ApiOperation({ summary: 'AI channel-preference accuracy vs actual engagement' })
  aiAccuracy(@CurrentUser() user: RequestUser) {
    return this.analytics.aiChannelAccuracy(user.companyId!);
  }

  @Get('timeline/:entityType/:entityId')
  @ApiOperation({ summary: 'Full notification timeline for an entity' })
  entityTimeline(
    @CurrentUser() user: RequestUser,
    @Param('entityType') entityType: string,
    @Param('entityId') entityId: string,
  ) {
    return this.timeline.forEntity(user.companyId!, entityType, entityId);
  }

  @Get('debug/:entityType/:entityId')
  @ApiOperation({ summary: 'PII-safe workflow execution timeline and node debugger' })
  debug(@CurrentUser() user: RequestUser, @Param('entityType') entityType: string, @Param('entityId') entityId: string) {
    return this.timeline.debugForEntity(user.companyId!, entityType, entityId);
  }

  @RequirePermission('settings:write')
  @Post('simulate')
  @ApiOperation({ summary: 'Dry-run a workflow scenario (no messages are sent)' })
  simulate(@CurrentUser() user: RequestUser, @Body() body: Omit<SimulationScenario, 'companyId'>) {
    return this.simulation.simulate({ ...body, companyId: user.companyId! });
  }

  @Get('workflows/:key')
  @ApiOperation({ summary: 'The currently-published workflow for this tenant' })
  workflow(@CurrentUser() user: RequestUser, @Param('key') key: string) {
    return this.registry.getPublished(user.companyId!, key);
  }

  @Get('workflow-catalog')
  @ApiOperation({ summary: 'Registered workflow nodes and trigger contracts for the visual studio' })
  catalog() {
    return this.registry.catalog();
  }

  @RequirePermission('settings:write')
  @Post('workflows/:key/validate')
  @ApiOperation({ summary: 'Compile and validate a workflow draft without publishing it' })
  validate(@CurrentUser() user: RequestUser, @Param('key') key: string, @Body() def: WorkflowGraphDef) {
    return this.registry.validate(user.companyId!, { ...def, key });
  }

  @Get('workflows/:key/versions')
  versions(@CurrentUser() user: RequestUser, @Param('key') key: string) {
    return this.registry.listVersions(user.companyId!, key);
  }

  @Get('workflows/:key/versions/:version')
  version(@CurrentUser() user: RequestUser, @Param('key') key: string, @Param('version') version: string) {
    const parsed = Number(version);
    if (!Number.isInteger(parsed) || parsed < 1) throw new BadRequestException('version must be a positive integer');
    return this.registry.getVersion(user.companyId!, key, parsed);
  }

  @RequirePermission('settings:write')
  @Post('workflows/:key/clone')
  clone(@CurrentUser() user: RequestUser, @Param('key') key: string, @Body() body: { version: number; newKey?: string }) {
    if (!Number.isInteger(body.version) || body.version < 1) throw new BadRequestException('version must be a positive integer');
    return this.registry.clone(user.companyId!, key, body.version, body.newKey);
  }

  @RequirePermission('settings:write')
  @Post('workflows/:key/publish')
  @ApiOperation({ summary: 'Compile + publish a new immutable workflow version' })
  publish(@CurrentUser() user: RequestUser, @Param('key') key: string, @Body() def: WorkflowGraphDef) {
    return this.registry.publish(user.companyId!, { ...def, key });
  }

  @Get('features')
  @ApiOperation({ summary: "This tenant's workflow feature flags, and which ones it may switch itself" })
  listFeatures(@CurrentUser() user: RequestUser) {
    return this.features.list(user.companyId!);
  }

  @RequirePermission('settings:write')
  @Post('features/:feature')
  @ApiOperation({ summary: 'Enable/disable a tenant-writable workflow feature for this tenant' })
  setFeature(
    @CurrentUser() user: RequestUser,
    @Param('feature', ParseWorkflowFeaturePipe) feature: WorkflowFeature,
    @Body() body: { enabled: boolean },
  ) {
    if (!TENANT_WRITABLE_FEATURES.has(feature)) {
      // Dark-launched features are rolled out per tenant by the platform team.
      throw new ForbiddenException({
        code: 'FEATURE_FLAG_PLATFORM_ONLY',
        message: `${feature} is enabled by the platform team, not by the organisation`,
        feature,
      });
    }
    return this.features.setEnabled(user.companyId!, feature, parseEnabled(body));
  }

  // ── Predictive AI (Phase 6) ────────────────────────────────────────────────
  @Get('predictive/portfolio')
  @ApiOperation({ summary: 'Expected collection recovery across open invoices' })
  portfolio(@CurrentUser() user: RequestUser) {
    return this.predictive.portfolioForecast(user.companyId!);
  }

  @Get('predictive/invoice/:invoiceId')
  @ApiOperation({ summary: 'Payment likelihood / churn / next-best-action for an invoice' })
  scoreInvoice(@CurrentUser() user: RequestUser, @Param('invoiceId') invoiceId: string) {
    return this.predictive.scoreInvoice(user.companyId!, invoiceId);
  }

  // ── Optimizer (Phase 4) ────────────────────────────────────────────────────
  @Get('optimizer/recommendations')
  @ApiOperation({ summary: 'Template/channel recommendations (advisory)' })
  optimizerRecs(@CurrentUser() user: RequestUser, @Query('since') since?: string) {
    return this.optimizer.recommend(user.companyId!, parseDateParam(since, 'since'));
  }

  // ── Autonomous assistant (Phase 7) — proposals need human approval ──────────
  @RequirePermission('settings:write')
  @Post('assistant/draft')
  @ApiOperation({ summary: 'Propose a dunning message draft (pending approval)' })
  draft(@CurrentUser() user: RequestUser, @Body() body: { invoiceId: string; tone: AssistantTone }) {
    return this.assistant.proposeDraft(user.companyId!, body.invoiceId, body.tone, user.id);
  }

  @RequirePermission('settings:write')
  @Post('assistant/summary')
  @ApiOperation({ summary: 'Propose a thread summary (pending approval)' })
  summary(@CurrentUser() user: RequestUser, @Body() body: { entityType: string; entityId: string }) {
    return this.assistant.proposeSummary(user.companyId!, body.entityType, body.entityId, user.id);
  }

  @RequirePermission('settings:write')
  @Post('assistant/escalation')
  @ApiOperation({ summary: 'Propose an escalation decision (pending approval)' })
  escalation(@CurrentUser() user: RequestUser, @Body() body: { invoiceId: string }) {
    return this.assistant.proposeEscalation(user.companyId!, body.invoiceId, user.id);
  }

  @Get('assistant/actions')
  @ApiOperation({ summary: 'List assistant proposals (optionally by status)' })
  assistantActions(@CurrentUser() user: RequestUser, @Query('status') status?: string) {
    return this.assistant.list(user.companyId!, status);
  }

  @RequirePermission('settings:write')
  @Post('assistant/actions/:id/approve')
  @ApiOperation({ summary: 'Approve an assistant proposal (human gate)' })
  approve(@CurrentUser() user: RequestUser, @Param('id') id: string) {
    return this.assistant.approve(user.companyId!, id, user.id);
  }

  @RequirePermission('settings:write')
  @Post('assistant/actions/:id/reject')
  @ApiOperation({ summary: 'Reject an assistant proposal' })
  reject(@CurrentUser() user: RequestUser, @Param('id') id: string) {
    return this.assistant.reject(user.companyId!, id, user.id);
  }

  // ── Policy CRUD (§7) ────────────────────────────────────────────────────────
  @Get('policies')
  @ApiOperation({ summary: 'List notification/dunning policies' })
  listPolicies(@CurrentUser() user: RequestUser, @Query('scope') scope?: string) {
    return this.policies.list(user.companyId!, scope);
  }

  @Get('policy-vocabulary')
  policyVocabulary() {
    return policyVocabulary();
  }

  @Get('policies/conflicts')
  conflicts(@CurrentUser() user: RequestUser, @Query('scope') scope?: string) {
    return this.policies.conflicts(user.companyId!, scope);
  }

  @RequirePermission('settings:write')
  @Post('policies/simulate')
  simulatePolicy(@CurrentUser() user: RequestUser, @Body() body: { scope?: string; facts?: Record<string, unknown> }) {
    return this.policies.simulate(user.companyId!, body.scope ?? 'dunning', body.facts ?? {});
  }

  @RequirePermission('settings:write')
  @Post('policies')
  @ApiOperation({ summary: 'Create a policy (condition → action)' })
  createPolicy(@CurrentUser() user: RequestUser, @Body() body: PolicyInput) {
    return this.policies.create(user.companyId!, body);
  }

  @RequirePermission('settings:write')
  @Patch('policies/:id')
  @ApiOperation({ summary: 'Update a policy' })
  updatePolicy(@CurrentUser() user: RequestUser, @Param('id') id: string, @Body() body: Partial<PolicyInput>) {
    return this.policies.update(user.companyId!, id, body);
  }

  @RequirePermission('settings:write')
  @Delete('policies/:id')
  @ApiOperation({ summary: 'Delete a policy' })
  deletePolicy(@CurrentUser() user: RequestUser, @Param('id') id: string) {
    return this.policies.remove(user.companyId!, id);
  }

}
