import { Body, Controller, Get, Param, ParseUUIDPipe, Patch, Post, Query, UseGuards } from '@nestjs/common';
import { ApiBearerAuth, ApiOperation, ApiTags } from '@nestjs/swagger';
import { Throttle } from '@nestjs/throttler';
import { AuditAction } from '@prisma/client';
import { CurrentUser } from '../../common/decorators/current-user.decorator';
import type { RequestUser } from '../../common/types/request-user';
import { PlatformAdminGuard } from '../platform/platform-admin.guard';
import { PlatformAuditService, type PlatformAuditAction } from '../platform/platform-audit.service';
import { ReasonedChangeDto } from '../platform/platform-change.dto';
import { runOnce } from '../platform/platform-once';
import { PrismaService } from '../../prisma/prisma.service';
import { automatedEmails } from './automated-emails';
import { AudienceQueryDto, CreateCampaignDto, StartCampaignDto, TestSendDto, UpdateCampaignDto } from './dto/marketing.dto';
import { MarketingCampaignService } from './marketing-campaign.service';

/**
 * Campaigns in the Control Center (mail plan 3.1): write news and offers, test them on the team, send them to
 * people who asked. Platform admins only; every change is audited, and starting, pausing, resuming or cancelling
 * one asks for a reason and is made once per request id.
 */
@ApiTags('platform')
@ApiBearerAuth()
@Controller('platform/marketing')
@UseGuards(PlatformAdminGuard)
@Throttle({ global: { ttl: 60_000, limit: 120 } })
export class PlatformMarketingController {
  constructor(
    private readonly campaigns: MarketingCampaignService,
    private readonly platformAudit: PlatformAuditService,
    private readonly prisma: PrismaService,
  ) {}

  private async record(admin: RequestUser, action: PlatformAuditAction, id: string, extra: { reason?: string; recordCode?: string; auditAction?: AuditAction; values?: Record<string, unknown> } = {}) {
    await this.platformAudit.logPlatformAction({
      userId: admin.id,
      adminEmail: admin.email,
      action,
      entityType: 'MarketingCampaign',
      entityId: id,
      recordCode: extra.recordCode,
      reason: extra.reason,
      auditAction: extra.auditAction ?? AuditAction.UPDATE,
      extra: extra.values,
      tenantCopy: false,
    });
  }

  /** A state change that asks for a reason and is made once per dialog. */
  private async once<T>(admin: RequestUser, dto: ReasonedChangeDto, scope: string, id: string, work: () => Promise<T>) {
    return runOnce(this.prisma, { scope, requestId: dto.requestId, payload: { id }, adminId: admin.id }, async () => work());
  }

  @Get('settings')
  @ApiOperation({ summary: 'Whether campaigns can be tested and sent, and what is missing' })
  settings() {
    return this.campaigns.readiness();
  }

  @Get('audience')
  @ApiOperation({ summary: 'How many people a campaign to a segment would reach right now' })
  audience(@Query() q: AudienceQueryDto) {
    return this.campaigns.audienceCount(q.segment ?? 'all');
  }

  @Get('automated')
  @ApiOperation({ summary: 'The emails the system sends by itself on a schedule (read only)' })
  automated() {
    return automatedEmails();
  }

  @Get('campaigns')
  @ApiOperation({ summary: 'Campaigns, newest first, with how many emails are in each state' })
  list() {
    return this.campaigns.list();
  }

  @Post('campaigns')
  @ApiOperation({ summary: 'Write a new campaign (a draft)' })
  async create(@CurrentUser() admin: RequestUser, @Body() dto: CreateCampaignDto) {
    const created = await this.campaigns.create(dto, admin.email);
    await this.record(admin, 'platform_marketing_campaign_create', created.id, { recordCode: created.name, auditAction: AuditAction.CREATE });
    return created;
  }

  @Get('campaigns/:id')
  @ApiOperation({ summary: 'One campaign with its results' })
  get(@Param('id', ParseUUIDPipe) id: string) {
    return this.campaigns.get(id);
  }

  @Patch('campaigns/:id')
  @ApiOperation({ summary: 'Edit a draft' })
  async update(@CurrentUser() admin: RequestUser, @Param('id', ParseUUIDPipe) id: string, @Body() dto: UpdateCampaignDto) {
    const updated = await this.campaigns.update(id, dto);
    await this.record(admin, 'platform_marketing_campaign_update', id, { recordCode: updated.name });
    return updated;
  }

  @Get('campaigns/:id/preview')
  @ApiOperation({ summary: 'The email as people will see it (sends nothing)' })
  preview(@Param('id', ParseUUIDPipe) id: string) {
    return this.campaigns.preview(id);
  }

  @Post('campaigns/:id/test')
  @Throttle({ global: { ttl: 60_000, limit: 6 } })
  @ApiOperation({ summary: 'Send one test email to a platform admin' })
  async test(@CurrentUser() admin: RequestUser, @Param('id', ParseUUIDPipe) id: string, @Body() dto: TestSendDto) {
    const sent = await this.campaigns.testSend(id, dto.to);
    await this.record(admin, 'platform_marketing_campaign_test', id, { values: { to: sent.to } });
    return sent;
  }

  @Post('campaigns/:id/start')
  @Throttle({ global: { ttl: 60_000, limit: 6 } })
  @ApiOperation({ summary: 'Send a campaign to everyone it is for, once the number of people is confirmed' })
  async start(@CurrentUser() admin: RequestUser, @Param('id', ParseUUIDPipe) id: string, @Body() dto: StartCampaignDto) {
    const started = await this.campaigns.start(id, { confirmCount: dto.confirmCount, requestId: dto.requestId, adminId: admin.id, adminEmail: admin.email });
    if (!started.replayed) {
      await this.record(admin, 'platform_marketing_campaign_start', id, { reason: dto.reason, values: { recipientCount: started.recipientCount } });
    }
    return started;
  }

  @Post('campaigns/:id/pause')
  @ApiOperation({ summary: 'Stop sending; what has gone out stays sent' })
  async pause(@CurrentUser() admin: RequestUser, @Param('id', ParseUUIDPipe) id: string, @Body() dto: ReasonedChangeDto) {
    const { value, replayed } = await this.once(admin, dto, 'platform:marketing:pause', id, () => this.campaigns.pause(id));
    if (!replayed) await this.record(admin, 'platform_marketing_campaign_pause', id, { reason: dto.reason });
    return value;
  }

  @Post('campaigns/:id/resume')
  @ApiOperation({ summary: 'Carry on sending a paused campaign' })
  async resume(@CurrentUser() admin: RequestUser, @Param('id', ParseUUIDPipe) id: string, @Body() dto: ReasonedChangeDto) {
    const { value, replayed } = await this.once(admin, dto, 'platform:marketing:resume', id, () => this.campaigns.resume(id));
    if (!replayed) await this.record(admin, 'platform_marketing_campaign_resume', id, { reason: dto.reason });
    return value;
  }

  @Post('campaigns/:id/cancel')
  @ApiOperation({ summary: 'End a campaign: what has not gone out never will' })
  async cancel(@CurrentUser() admin: RequestUser, @Param('id', ParseUUIDPipe) id: string, @Body() dto: ReasonedChangeDto) {
    const { value, replayed } = await this.once(admin, dto, 'platform:marketing:cancel', id, () => this.campaigns.cancel(id));
    if (!replayed) await this.record(admin, 'platform_marketing_campaign_cancel', id, { reason: dto.reason });
    return value;
  }
}
