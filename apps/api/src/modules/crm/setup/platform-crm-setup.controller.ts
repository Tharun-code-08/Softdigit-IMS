import { BadRequestException, Body, Controller, Delete, Get, HttpCode, Param, ParseIntPipe, ParseUUIDPipe, Post, Put, Query, UseGuards } from '@nestjs/common';
import { ApiOperation, ApiTags } from '@nestjs/swagger';
import { Throttle } from '@nestjs/throttler';
import { z } from 'zod';
import { CurrentUser } from '../../../common/decorators/current-user.decorator';
import { TenantContext } from '../../../common/tenant/tenant-context';
import type { RequestUser } from '../../../common/types/request-user';
import { PlatformAdminGuard } from '../../platform/platform-admin.guard';
import { CrmSetupService } from './crm-setup.service';
import { PACK_LIST } from './packs';

const uuid = new ParseUUIDPipe();
const reason = z.string().trim().min(3, 'Say why').max(500);
const saveSchema = z.strictObject({ revision: z.number().int().min(0), basedOn: z.number().int().min(0), document: z.unknown() });
const publishSchema = z.strictObject({ revision: z.number().int().min(1), reason });
const backSchema = z.strictObject({ version: z.number().int().min(0), reason });
const trySchema = z.strictObject({
  document: z.unknown(),
  samples: z.array(z.strictObject({ shopId: z.string().uuid().nullish(), source: z.string().max(40).optional(), city: z.string().max(80).optional(), productGroup: z.string().max(100).optional(), need: z.string().max(500).optional(), budget: z.string().max(20).optional(), neededBy: z.string().max(10).optional(), answers: z.record(z.string().max(40), z.string().max(500)).optional() })).max(10),
});

const packSchema = z.strictObject({ document: z.unknown(), pack: z.string().max(40) });

const tryAutomationSchema = z.strictObject({
  document: z.unknown(),
  automationKey: z.string().max(40),
  sample: z.strictObject({ source: z.string().max(40).default(''), status: z.string().max(40).default(''), temperature: z.string().max(10).default(''), city: z.string().max(80).default(''), product_group: z.string().max(100).default(''), budget: z.number().min(0).nullable().default(null), owner: z.string().max(40).default(''), label: z.array(z.string().max(40)).max(10).default([]), replied: z.boolean().default(false) }),
});

function read<T>(schema: z.ZodType<T>, body: unknown): T {
  const parsed = schema.safeParse(body);
  if (!parsed.success) throw new BadRequestException(parsed.error.issues[0].message);
  return parsed.data;
}

/**
 * The CRM setup of one customer, for Control Center. Bodies are read by schemas, not class-validator, so nothing in
 * the document is converted on the way (`"false"` would become true).
 */
@ApiTags('platform')
@Controller('platform/tenants/:companyId/crm-setup')
@UseGuards(PlatformAdminGuard)
@Throttle({ global: { ttl: 60_000, limit: 120 } })
export class PlatformCrmSetupController {
  constructor(private readonly setups: CrmSetupService) {}

  /** Runs as the customer's company, so row-level security keeps the work inside it. */
  private as<T>(companyId: string, work: () => Promise<T>): Promise<T> {
    return TenantContext.run({ companyId, inRLSTx: false, systemAccess: false }, work);
  }

  @Get()
  @ApiOperation({ summary: 'The live setup, the draft with its changes, the versions, and who can be given leads' })
  overview(@Param('companyId', uuid) companyId: string) {
    return this.as(companyId, async () => ({ ...(await this.setups.overview(companyId)), shops: await this.setups.people(companyId), customerGroups: await this.setups.customerGroups(companyId), templates: await this.setups.templates(companyId), connections: await this.setups.connections(companyId), emailTemplates: await this.setups.emailTemplates(companyId), aiUse: await this.setups.aiUse(companyId), packs: PACK_LIST }));
  }

  @Put('draft')
  save(@Param('companyId', uuid) companyId: string, @Body() body: unknown, @CurrentUser() actor: RequestUser) {
    const { document, ...at } = read(saveSchema, body);
    return this.as(companyId, () => this.setups.saveDraft(companyId, at, document, actor.id));
  }

  @Delete('draft')
  discard(@Param('companyId', uuid) companyId: string, @Query('revision', ParseIntPipe) revision: number) {
    return this.as(companyId, () => this.setups.discardDraft(companyId, revision));
  }

  @Post('apply-pack')
  @HttpCode(200)
  @ApiOperation({ summary: 'A pack laid on a setup, keeping what the shop changed. Nothing is saved' })
  applyPack(@Param('companyId', uuid) companyId: string, @Body() body: unknown) {
    const { document, pack } = read(packSchema, body);
    return this.as(companyId, async () => this.setups.applyPack(document, pack));
  }

  @Post('try')
  @HttpCode(200)
  @ApiOperation({ summary: 'Where made-up leads would go. Nothing is saved' })
  try(@Param('companyId', uuid) companyId: string, @Body() body: unknown) {
    const { document, samples } = read(trySchema, body);
    return this.as(companyId, () => this.setups.trySamples(companyId, document, samples));
  }

  @Post('try-automation')
  @HttpCode(200)
  @ApiOperation({ summary: 'What one automation would do for a made-up lead. Nothing is written or sent' })
  tryAutomation(@Param('companyId', uuid) companyId: string, @Body() body: unknown) {
    const { document, automationKey, sample } = read(tryAutomationSchema, body);
    return this.as(companyId, () => this.setups.tryAutomation(companyId, document, automationKey, sample));
  }

  @Post('publish')
  @HttpCode(200)
  publish(@Param('companyId', uuid) companyId: string, @Body() body: unknown, @CurrentUser() actor: RequestUser) {
    const input = read(publishSchema, body);
    return this.as(companyId, () => this.setups.publish(companyId, input.revision, input.reason, actor.id));
  }

  @Post('go-back')
  @HttpCode(200)
  goBack(@Param('companyId', uuid) companyId: string, @Body() body: unknown, @CurrentUser() actor: RequestUser) {
    const input = read(backSchema, body);
    return this.as(companyId, () => this.setups.goBack(companyId, input.version, input.reason, actor.id));
  }
}
