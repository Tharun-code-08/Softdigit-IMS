import { BadRequestException, ConflictException, Injectable, NotFoundException } from '@nestjs/common';
import { AuditAction, Prisma } from '@prisma/client';
import { runOnce } from '../platform/platform-once';
import {
  FEATURE_FLAG_SCOPE,
  FEATURE_NEEDS,
  FeatureFlagsService,
  FLAG_INFO,
  FLAG_KILLS_KEY,
  isWorkflowFeature,
  parseKills,
  TENANT_WRITABLE_FEATURES,
  WORKFLOW_FEATURES,
  type WorkflowFeature,
} from '../../common/workflow-engine/ops/feature-flags.service';
import { TenantContext } from '../../common/tenant/tenant-context';
import type { RequestUser } from '../../common/types/request-user';
import { PrismaService } from '../../prisma/prisma.service';
import { PlatformAuditService } from '../platform/platform-audit.service';

/** Platform-admin reads and writes of a tenant's workflow feature flags (#243). */
@Injectable()
export class PlatformFeatureFlagsService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly flags: FeatureFlagsService,
    private readonly platformAudit: PlatformAuditService,
  ) {}

  list(companyId: string) {
    return this.inTenant(companyId, () => this.flags.list(companyId));
  }

  /**
   * One shop's flag, with why (release 11). Runs once per request id, so a double click or a retry sets it and
   * writes the trail once; setting a flag to a value is itself repeatable, so a retry after a failure is safe.
   */
  async set(companyId: string, feature: WorkflowFeature, enabled: boolean, actor: RequestUser, change: { reason: string; requestId: string }) {
    await this.inTenant(companyId, async () => undefined);
    const outcome = await runOnce(this.prisma, { scope: 'platform-flag-tenant', requestId: change.requestId, payload: { companyId, feature, enabled, reason: change.reason }, adminId: actor.id }, () =>
      this.inTenant(companyId, async () => {
        await this.assertFits(companyId, feature, enabled);
        return this.flags.setEnabled(companyId, feature, enabled);
      }),
    );
    const result = outcome.value;
    if (outcome.replayed) return { ...result, replayed: true };
    return this.inTenant(companyId, async () => {
      await this.platformAudit.logPlatformAction({
        userId: actor.id,
        adminEmail: actor.email,
        companyId,
        action: 'platform_feature_flag_set',
        entityType: 'FeatureFlag',
        entityId: companyId,
        recordCode: feature,
        // previous is null when the tenant had no override; say what was in effect then.
        oldValues: { enabled: result.previous, effective: result.previousEffective, source: result.previousSource },
        extra: { feature, enabled },
        reason: change.reason,
      });
      return { ...result, replayed: false };
    });
  }

  /**
   * Every flag across the platform (Control Center release 7): what it is, who owns it, its
   * default, how many tenants override it each way, whether it is switched off for everyone, and
   * why it may be stale. Overrides are counted, never listed with tenant names.
   */
  async registry(now = new Date()) {
    const [overrides, activeCompanies, kills] = await TenantContext.runWithSystemAccess(() =>
      Promise.all([
        this.prisma.notificationPolicy.findMany({ where: { scope: FEATURE_FLAG_SCOPE, name: { in: [...WORKFLOW_FEATURES] } }, select: { name: true, action: true } }),
        this.prisma.company.count({ where: { isActive: true } }),
        this.flags.killed(),
      ]),
    );
    const on = (a: unknown) => typeof a === 'object' && a !== null && (a as { enabled?: unknown }).enabled === true;
    const today = now.toISOString().slice(0, 10);
    return {
      activeCompanies,
      checkedOn: today,
      flags: WORKFLOW_FEATURES.map((feature) => {
        const info = FLAG_INFO[feature];
        const defaults = this.flags.defaults(feature);
        const rows = overrides.filter((o) => o.name === feature);
        const overridesOn = rows.filter((o) => on(o.action)).length;
        const overridesOff = rows.length - overridesOn;
        const kill = kills[feature] ?? null;
        const tenantsOn = kill ? 0 : defaults.effective ? Math.max(0, activeCompanies - overridesOff) : overridesOn;
        const stale: string[] = [];
        if (info.kind === 'rollout' && !info.reviewBy) stale.push('A rollout flag with no review date.');
        if (info.reviewBy && info.reviewBy < today) stale.push(`Past its review date (${info.reviewBy}).`);
        if (info.kind === 'rollout' && defaults.effective && overridesOff === 0) stale.push('On for every tenant: the flag can be removed from the code.');
        if (info.kind === 'rollout' && !defaults.effective && overridesOn === 0) stale.push('On for no tenant.');
        return {
          feature,
          ...info,
          control: TENANT_WRITABLE_FEATURES.has(feature) ? 'tenant' : 'platform',
          defaults,
          overridesOn,
          overridesOff,
          tenantsOn,
          killed: kill ? { at: kill.at, reason: kill.reason } : null,
          stale,
        };
      }),
    };
  }

  /**
   * The emergency off switch: turns a flag off for every tenant at once, whatever their own
   * setting, and lifting it restores each tenant's setting. Takes effect on this instance at once
   * and on others within 10 seconds.
   */
  async setKilled(admin: RequestUser, feature: string, killed: boolean, reason: string, requestId: string) {
    if (!isWorkflowFeature(feature)) throw new BadRequestException('Unknown feature flag');
    const outcome = await runOnce(this.prisma, { scope: 'platform-flags', requestId, payload: { feature, killed, reason }, adminId: admin.id }, async (tx) => {
      await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtextextended(${FLAG_KILLS_KEY}, 0))`;
      const current = parseKills((await tx.systemSetting.findUnique({ where: { key: FLAG_KILLS_KEY }, select: { value: true } }))?.value);
      const was = !!current[feature];
      if (killed) current[feature] = { at: new Date().toISOString(), byId: admin.id, reason };
      else delete current[feature];
      await tx.systemSetting.upsert({
        where: { key: FLAG_KILLS_KEY },
        create: { key: FLAG_KILLS_KEY, value: current as unknown as Prisma.InputJsonValue, createdById: admin.id, updatedById: admin.id },
        update: { value: current as unknown as Prisma.InputJsonValue, updatedById: admin.id },
      });
      return { feature, killed, changed: was !== killed };
    });
    this.flags.clearKills();
    if (!outcome.replayed && outcome.value.changed) {
      await this.platformAudit.logPlatformAction({
        userId: admin.id,
        adminEmail: admin.email,
        action: 'platform_feature_flag_kill',
        entityType: 'FeatureFlag',
        entityId: feature,
        recordCode: feature,
        reason,
        oldValues: { killed: !killed },
        extra: { killed },
        auditAction: AuditAction.UPDATE,
      });
    }
    return { ...outcome.value, replayed: outcome.replayed };
  }

  /** A part is on for a company only together with the parts it needs. */
  private async assertFits(companyId: string, feature: WorkflowFeature, enabled: boolean): Promise<void> {
    const isOn = new Set((await this.flags.list(companyId)).filter((one) => one.enabled).map((one) => one.feature));
    const missing = (FEATURE_NEEDS[feature] ?? []).filter((one) => !isOn.has(one));
    if (enabled && missing.length) throw new ConflictException(`Switch on ${missing.join(' and ')} first. ${feature} does not work otherwise.`);
    const users = WORKFLOW_FEATURES.filter((one) => isOn.has(one) && FEATURE_NEEDS[one]?.includes(feature));
    if (!enabled && users.length) throw new ConflictException(`Switch off ${users.join(' and ')} first. Without ${feature} it does not work.`);
  }

  /** Runs `work` as the target company, so RLS scopes every query to it. */
  private inTenant<T>(companyId: string, work: () => Promise<T>): Promise<T> {
    return TenantContext.run({ companyId, inRLSTx: false, systemAccess: false }, async () => {
      const company = await this.prisma.company.findUnique({ where: { id: companyId }, select: { id: true } });
      if (!company) throw new NotFoundException('Company not found');
      return work();
    });
  }
}
