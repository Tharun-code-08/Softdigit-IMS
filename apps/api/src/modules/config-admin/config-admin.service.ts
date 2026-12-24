import { RevenueFiguresService } from '../platform/revenue-figures.service';
import { BadRequestException, Injectable, NotFoundException } from '@nestjs/common';
import { LifecycleStage, MembershipStatus, Prisma, SubscriptionPlan, SubscriptionStatus, TenantModuleConfig } from '@prisma/client';
import { withHrMarks } from '../../common/auth/hr-marks';
import { resolveRolePermissions } from '../../common/auth/role-permissions';
import { ConfigDraftService, DraftRevisionConflictException } from '../../common/config/config-draft.service';
import { ConfigPublishService } from '../../common/config/config-publish.service';
import { ConfigResolverService } from '../../common/config/config-resolver.service';
import { checkSnapshot, readSnapshot } from '../../common/config/config-compatibility';
import { configPiiIssues, customFieldPiiIssues } from '../../common/config/config-pii';
import { ConfigIncompatibleException, ConfigValidationException } from '../../common/config/config-snapshot';
import { SnapshotIncompatibleError, schemaProblem } from '../../common/config/snapshot-migrations';
import { BUSINESS_TEMPLATES, exportFromSnapshot, parseConfigExport, templateImport } from '../../common/config/config-transfer';
import { z } from 'zod';
import { MODULE_KEYS, MODULE_REGISTRY, ModuleKey, isModuleKey } from '../../common/config/module-registry';
import { ModuleRegistryService } from '../../common/config/module-registry.service';
import { UserPreferenceService } from '../../common/config/user-preference.service';
import { entitledTo, loadGrantedFeatures } from '../../common/plans/feature-grants';
import { TenantContext } from '../../common/tenant/tenant-context';
import type { RequestUser } from '../../common/types/request-user';
import { buildMeta, prismaCursorArgs } from '../../common/utils/pagination';
import { PrismaService } from '../../prisma/prisma.service';
import { PlatformAuditService } from '../platform/platform-audit.service';
import type { ListTenantsQueryDto, SetDraftModuleDto } from './dto/config-admin.dto';
import { memberOf, NOT_STAFF, roleInCompany } from '../../common/auth/company-members';
import { lastPaidSignIns } from '../../common/auth/paid-sign-ins';

type TenantSummary = {
  id: string;
  companyCode: string;
  companyName: string;
  isActive: boolean;
  subscriptionPlan: SubscriptionPlan;
  subscriptionStatus: SubscriptionStatus;
  billingCycle?: Prisma.CompanyGetPayload<{ select: { billingCycle: true } }>['billingCycle'];
  trialEndsAt?: Date | null;
  subscriptionEndsAt?: Date | null;
  suspendedAt?: Date | null;
  suspendedReason?: string | null;
  complimentary?: boolean;
};

/**
 * Each module's settings schema as JSON Schema, so the admin console can render a form
 * for any setting defined in code. Cross-field refinements are not representable and
 * stay server-side validation.
 */
const CONFIG_JSON_SCHEMAS = Object.fromEntries(
  MODULE_KEYS.map((key) => [
    key,
    z.toJSONSchema(MODULE_REGISTRY[key].configSchema, { unrepresentable: 'any', io: 'input' }),
  ]),
) as unknown as Record<ModuleKey, Record<string, unknown>>;

const importRequestSchema = z.union([
  z.strictObject({ templateKey: z.string().min(1) }),
  z.strictObject({ file: z.unknown().refine((value) => value !== undefined) }),
]);

const CONFIG_AUDIT_ENTITY_TYPES = ['ConfigVersion', 'TenantModuleConfig', 'FeatureFlag', 'CustomFieldDefinition', 'WorkflowGraph', 'NotificationPolicy'];

const draftView = (row: TenantModuleConfig | null | undefined) =>
  row ? { id: row.id, enabled: row.enabled, config: row.config, revision: row.revision, updatedAt: row.updatedAt, updatedBy: row.updatedBy } : null;

/**
 * Platform-admin operations on one tenant's config. Every call runs with the
 * target company as the tenant context, so row-level security scopes reads to
 * that company instead of the admin's own.
 */
@Injectable()
export class ConfigAdminService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly drafts: ConfigDraftService,
    private readonly publisher: ConfigPublishService,
    private readonly resolver: ConfigResolverService,
    private readonly registry: ModuleRegistryService,
    private readonly preferences: UserPreferenceService,
    private readonly platformAudit: PlatformAuditService,
    private readonly revenue: RevenueFiguresService,
  ) {}

  assertModuleKey(key: string): ModuleKey {
    if (!isModuleKey(key)) throw new BadRequestException({ message: `Unknown module "${key}"`, code: 'UNKNOWN_MODULE' });
    return key;
  }

  async listTenants(query: ListTenantsQueryDto) {
    const search = query.search?.trim();
    const { take, skip, cursor } = prismaCursorArgs({ take: query.take ?? 20, cursor: query.cursor });
    const now = new Date();
    const where: Prisma.CompanyWhereInput = {
      ...(search ? { OR: [{ companyName: { contains: search, mode: 'insensitive' } }, { companyCode: { contains: search, mode: 'insensitive' } }] } : {}),
      ...(query.plan ? { subscriptionPlan: query.plan } : {}),
      ...(query.status ? { subscriptionStatus: query.status } : {}),
      ...(query.state === 'working' ? { isActive: true, suspendedAt: null } : {}),
      ...(query.state === 'suspended' ? { suspendedAt: { not: null } } : {}),
      ...(query.state === 'inactive' ? { isActive: false } : {}),
      ...(query.state === 'complimentary' ? { complimentary: true } : {}),
      // The daily health job writes one snapshot per shop per day; at risk = the latest (today's or yesterday's) says so.
      ...(query.state === 'at_risk' ? { isActive: true, engagementSnapshots: { some: { lifecycleStage: LifecycleStage.AT_RISK, snapshotDate: { gte: new Date(now.getTime() - 2 * 86_400_000) } } } } : {}),
      ...(query.trialEndingDays ? { subscriptionPlan: SubscriptionPlan.TRIAL, trialEndsAt: { gt: now, lte: new Date(now.getTime() + query.trialEndingDays * 86_400_000) } } : {}),
    };
    // Date sorts list only rows that have the date, so cursor paging never meets a NULL in the sort key.
    if (query.sort === 'trial_end') where.trialEndsAt = { ...(where.trialEndsAt as Prisma.DateTimeNullableFilter | undefined), not: null };
    if (query.sort === 'paid_until') where.subscriptionEndsAt = { not: null };
    const orderBy: Prisma.CompanyOrderByWithRelationInput[] =
      query.sort === 'name'
        ? [{ companyName: 'asc' }, { id: 'asc' }]
        : query.sort === 'trial_end'
          ? [{ trialEndsAt: 'asc' }, { id: 'asc' }]
          : query.sort === 'paid_until'
            ? [{ subscriptionEndsAt: 'asc' }, { id: 'asc' }]
            : [{ createdAt: 'desc' }, { id: 'asc' }];
    // Listing tenants is the one cross-company read here; companies has forced RLS.
    const rows = await TenantContext.runWithSystemAccess(() =>
      this.prisma.company.findMany({
        take,
        skip,
        cursor,
        where,
        orderBy,
        select: {
          id: true,
          companyCode: true,
          companyName: true,
          isActive: true,
          subscriptionPlan: true,
          subscriptionStatus: true,
          billingCycle: true,
          trialEndsAt: true,
          subscriptionEndsAt: true,
          suspendedAt: true,
          complimentary: true,
          createdAt: true,
          configVersions: { orderBy: { version: 'desc' }, take: 1, select: { version: true, publishedAt: true } },
        },
      }),
    );
    const { items, meta } = buildMeta(rows, take - 1);
    const extra = await this.listExtras(items.map((c) => c.id), now);
    return {
      items: items.map(({ configVersions, ...company }) => ({ ...company, activeConfig: configVersions[0] ?? null, ...extra(company.id) })),
      meta,
    };
  }

  /** Last activity (latest sign-in), seats in use and MRR (money actually paid) for one page of the shops list. */
  private async listExtras(ids: string[], now: Date) {
    if (ids.length === 0) return () => ({ lastActivityAt: null, seats: 0, mrrInr: 0, listPriceMrrInr: 0, healthStage: null });
    const [signIns, seats, snapshots, figures] = await TenantContext.runWithSystemAccess(() =>
      Promise.all([
        lastPaidSignIns(this.prisma, { companyIds: ids }),
        this.prisma.companyMembership.groupBy({ by: ['companyId'], where: { companyId: { in: ids }, status: MembershipStatus.ACTIVE, role: NOT_STAFF }, _count: { _all: true } }),
        this.prisma.companyEngagementSnapshot.findMany({ where: { companyId: { in: ids } }, distinct: ['companyId'], orderBy: [{ companyId: 'asc' }, { snapshotDate: 'desc' }], select: { companyId: true, lifecycleStage: true } }),
        this.revenue.compute(now, ids),
      ]),
    );
    const last = signIns;
    const seat = new Map(seats.map((r) => [r.companyId, r._count._all]));
    const stage = new Map(snapshots.map((r) => [r.companyId, r.lifecycleStage]));
    return (id: string) => {
      const r = figures.perShop.get(id);
      return {
        lastActivityAt: last.get(id) ?? null,
        seats: seat.get(id) ?? 0,
        mrrInr: r ? Math.round(r.paidMrrPaise / 100) : 0,
        listPriceMrrInr: r?.listMrrInr ?? 0,
        healthStage: stage.get(id) ?? null,
      };
    };
  }

  getTenant(companyId: string) {
    return this.inTenant(companyId, async (company) => {
      const [shops, active, draftCount] = await Promise.all([
        this.prisma.shop.findMany({
          where: { companyId },
          orderBy: { shopNumber: 'asc' },
          select: { id: true, shopNumber: true, shopName: true, isActive: true },
        }),
        this.publisher.activeVersion(companyId),
        this.prisma.tenantModuleConfig.count({ where: { companyId } }),
      ]);
      return {
        ...company,
        shops,
        activeConfig: active ? { version: active.version, publishedAt: active.publishedAt, publishedBy: active.publishedBy } : null,
        draftCount,
      };
    });
  }

  listDrafts(companyId: string) {
    return this.inTenant(companyId, async () => {
      const rows = await this.drafts.list(companyId);
      return {
        modules: this.registry.all().map((mod) => ({
          key: mod.key,
          label: mod.label,
          sidebarSection: mod.sidebarSection,
          app: mod.app,
          alsoInApps: mod.alsoInApps,
          defaultEnabled: mod.defaultEnabled,
          alwaysEnabled: mod.alwaysEnabled,
          planGate: mod.planGate,
          requiredPermission: mod.requiredPermission,
          dependsOn: mod.dependsOn,
          defaults: mod.defaults,
          customizableFields: mod.customizableFields,
          supportsCustomFields: mod.supportsCustomFields,
          lockedMandatoryFields: mod.lockedMandatoryFields,
          shopOverridable: mod.shopOverridable,
          configSchema: CONFIG_JSON_SCHEMAS[mod.key],
          draft: draftView(rows.find((r) => r.moduleKey === mod.key && r.shopId === null)),
          shops: rows
            .filter((r) => r.moduleKey === mod.key && r.shopId !== null)
            .map((r) => ({ shopId: r.shopId, ...draftView(r) })),
        })),
      };
    });
  }

  /** Creates the draft row for this scope, or updates it when `revision` matches. */
  setDraft(companyId: string, shopId: string | null, key: string, body: SetDraftModuleDto, actor: RequestUser) {
    const moduleKey = this.assertModuleKey(key);
    return this.inTenant(companyId, async () => {
      const existing = await this.findDraft(companyId, shopId, moduleKey);
      let row: TenantModuleConfig;
      if (!existing) {
        if (body.revision !== undefined) throw new DraftRevisionConflictException(body.revision, 0);
        row = await this.drafts.create({
          companyId,
          shopId,
          moduleKey,
          enabled: body.enabled ?? null,
          config: body.config,
          actorId: actor.id,
        });
      } else {
        if (body.revision === undefined) throw new DraftRevisionConflictException(0, existing.revision);
        row = await this.drafts.update({
          companyId,
          id: existing.id,
          expectedRevision: body.revision,
          enabled: body.enabled === undefined ? existing.enabled : body.enabled,
          config: body.config,
          actorId: actor.id,
        });
      }
      await this.audit(actor, companyId, 'platform_config_draft_set', 'TenantModuleConfig', row.id, {
        before: draftView(existing),
        after: { moduleKey, shopId, ...draftView(row) },
      });
      return draftView(row);
    });
  }

  /** Deletes the draft row so the scope falls back to the registry (or company) value. */
  resetDraft(companyId: string, shopId: string | null, key: string, revision: number | undefined, actor: RequestUser) {
    const moduleKey = this.assertModuleKey(key);
    return this.inTenant(companyId, async () => {
      const existing = await this.findDraft(companyId, shopId, moduleKey);
      if (!existing) return { reset: false };
      if (revision === undefined) throw new DraftRevisionConflictException(0, existing.revision);
      await this.drafts.remove({ companyId, id: existing.id, expectedRevision: revision });
      await this.audit(actor, companyId, 'platform_config_draft_reset', 'TenantModuleConfig', existing.id, {
        before: { moduleKey, shopId, ...draftView(existing) },
        after: null,
      });
      return { reset: true };
    });
  }

  /** A published version as a file for another environment. No company data or ids. */
  exportVersion(companyId: string, version: number, actor: RequestUser) {
    return this.inTenant(companyId, async () => {
      const row = await this.prisma.configVersion.findUnique({ where: { companyId_version: { companyId, version } } });
      if (!row) throw new NotFoundException(`Config version ${version} not found`);
      // Exported in this release's format; a version it cannot read is refused with the reason.
      let snapshot: ReturnType<typeof readSnapshot>['snapshot'];
      try {
        snapshot = readSnapshot(row.snapshot).snapshot;
      } catch (err) {
        if (!(err instanceof SnapshotIncompatibleError)) throw err;
        throw new ConfigIncompatibleException(`Version ${version} cannot be exported from this release. ${err.message}`);
      }
      await this.audit(actor, companyId, 'platform_config_export', 'ConfigVersion', row.id, { before: null, after: { version } });
      return exportFromSnapshot(snapshot, new Date());
    });
  }

  listTemplates() {
    return BUSINESS_TEMPLATES.map(({ key, version, metadata, configuration }) => ({
      key,
      version,
      ...metadata,
      modules: configuration.modules,
    }));
  }

  /** Loads a file or a template into the drafts. It never publishes. */
  importDraft(companyId: string, body: unknown, actor: RequestUser) {
    const parsed = importRequestSchema.safeParse(body);
    if (!parsed.success) throw new BadRequestException('Send either templateKey or file');
    const request = parsed.data;
    const template = 'templateKey' in request ? BUSINESS_TEMPLATES.find((t) => t.key === request.templateKey) : undefined;
    if ('templateKey' in request && !template) throw new NotFoundException(`Template "${request.templateKey}" not found`);
    const draft = template ? templateImport(template) : parseConfigExport('file' in request ? request.file : undefined);
    const personalData = [
      ...draft.modules.flatMap((row) => configPiiIssues(row.config, `modules.${row.moduleKey}.config`)),
      ...draft.customFields.flatMap((field) => customFieldPiiIssues(field, `customFields.${field.moduleKey}.${field.fieldKey}`)),
    ];
    if (personalData.length) throw new ConfigValidationException(personalData);

    return this.inTenant(companyId, async (company) => {
      const preview = await this.publisher.importDrafts({ companyId, draft, actorId: actor.id });
      await this.audit(actor, companyId, 'platform_config_import', 'TenantModuleConfig', companyId, {
        before: null,
        after: {
          source: template ? { templateKey: template.key, templateVersion: template.version } : 'file',
          mode: draft.mode,
          modules: draft.modules.length,
          customFields: draft.customFields.length,
          issues: preview.issues.length,
        },
      });
      // The plan still blocks these at runtime; the admin should know before publishing.
      const grants = await loadGrantedFeatures(this.prisma, companyId);
      const planLocked = draft.modules
        .filter((row) => {
          const gate = MODULE_REGISTRY[row.moduleKey as ModuleKey].planGate;
          return row.enabled && gate !== null && !entitledTo(company.subscriptionPlan, gate, grants);
        })
        .map((row) => row.moduleKey);
      return { mode: draft.mode, planLocked, preview };
    });
  }

  preview(companyId: string) {
    return this.inTenant(companyId, () => this.publisher.compileDraft(companyId));
  }

  publish(companyId: string, expectedBaseVersion: number, note: string | undefined, actor: RequestUser) {
    return this.inTenant(companyId, async () => {
      const result = await this.publisher.publish({ companyId, expectedBaseVersion, actorId: actor.id, note });
      await this.audit(actor, companyId, 'platform_config_publish', 'ConfigVersion', result.version.id, {
        before: { version: expectedBaseVersion },
        after: { version: result.version.version, changeCount: result.changes.length },
      });
      return result;
    });
  }

  rollback(companyId: string, targetVersion: number, expectedBaseVersion: number, note: string | undefined, actor: RequestUser) {
    return this.inTenant(companyId, async () => {
      const result = await this.publisher.rollback({ companyId, targetVersion, expectedBaseVersion, actorId: actor.id, note });
      await this.audit(actor, companyId, 'platform_config_rollback', 'ConfigVersion', result.version.id, {
        before: { version: expectedBaseVersion },
        after: { version: result.version.version, sourceVersion: targetVersion, changeCount: result.changes.length },
      });
      return result;
    });
  }

  /** Every published version; `readable` says whether this release can roll back to or export it (#202). */
  listVersions(companyId: string) {
    return this.inTenant(companyId, async () => {
      const rows = await this.prisma.configVersion.findMany({
        where: { companyId },
        orderBy: { version: 'desc' },
        select: { id: true, version: true, schemaVersion: true, appVersion: true, sourceVersion: true, changeNote: true, publishedBy: true, publishedAt: true },
      });
      return rows.map((row) => ({ ...row, readable: schemaProblem(row.schemaVersion) === null }));
    });
  }

  getVersion(companyId: string, version: number) {
    return this.inTenant(companyId, async () => {
      const row = await this.prisma.configVersion.findUnique({ where: { companyId_version: { companyId, version } } });
      if (!row) throw new NotFoundException(`Config version ${version} not found`);
      // How this release reads it: compatible, migrated, degraded (with what was replaced) or incompatible.
      return { ...row, compatibility: checkSnapshot(row.snapshot) };
    });
  }

  diff(companyId: string, from: number, to: number) {
    return this.inTenant(companyId, async () => ({ from, to, changes: await this.publisher.diff(companyId, from, to) }));
  }

  /** What a request in this company (optionally at a shop, as a user) actually runs with. */
  effective(companyId: string, shopId?: string, userId?: string) {
    return this.inTenant(companyId, async (company) => {
      if (shopId) {
        const shop = await this.prisma.shop.findFirst({ where: { id: shopId, companyId }, select: { id: true } });
        if (!shop) throw new NotFoundException('Shop not found in this company');
      }
      const config = await this.resolver.resolve({ shopId: shopId ?? null, explain: true });
      if (!userId) return { config };

      const user = await this.prisma.user.findFirst({
        where: { id: userId, deletedAt: null, ...memberOf(companyId, { staff: 'include' }) },
        select: { id: true, email: true, role: { select: { name: true, permissions: true } }, memberships: { where: { companyId }, select: { isHr: true, seesPay: true, role: { select: { name: true, permissions: true } } }, take: 1 } },
      });
      if (!user) throw new NotFoundException('User not found in this company');
      const permissions = new Set(withHrMarks(await resolveRolePermissions(this.prisma, companyId, roleInCompany(user)), user.memberships[0]));
      return {
        config,
        user: {
          id: user.id,
          email: user.email,
          role: user.role.name,
          usableModules: this.registry.usableModules(config, company.subscriptionPlan, permissions, await loadGrantedFeatures(this.prisma, companyId)),
          preferences: await this.preferences.get(user.id),
        },
      };
    });
  }

  configAudit(companyId: string, take: number | undefined, cursor: string | undefined) {
    return this.inTenant(companyId, async () => {
      const page = prismaCursorArgs({ take: take ?? 20, cursor });
      const { skip, cursor: from } = page;
      const rows = await this.prisma.auditLog.findMany({
        take: page.take,
        skip,
        cursor: from,
        where: { companyId, entityType: { in: CONFIG_AUDIT_ENTITY_TYPES } },
        orderBy: [{ createdAt: 'desc' }, { id: 'desc' }],
        select: {
          id: true,
          action: true,
          entityType: true,
          entityId: true,
          userId: true,
          oldValues: true,
          newValues: true,
          ipAddress: true,
          createdAt: true,
        },
      });
      return buildMeta(rows, page.take - 1);
    });
  }

  private findDraft(companyId: string, shopId: string | null, moduleKey: ModuleKey) {
    return this.prisma.tenantModuleConfig.findFirst({ where: { companyId, shopId, moduleKey } });
  }

  private async inTenant<T>(
    companyId: string,
    work: (company: TenantSummary) => Promise<T>,
  ): Promise<T> {
    return TenantContext.run({ companyId, inRLSTx: false, systemAccess: false }, async () => {
      const company = await this.prisma.company.findUnique({
        where: { id: companyId },
        select: {
          id: true,
          companyCode: true,
          companyName: true,
          isActive: true,
          subscriptionPlan: true,
          subscriptionStatus: true,
          billingCycle: true,
          trialEndsAt: true,
          subscriptionEndsAt: true,
          suspendedAt: true,
          suspendedReason: true,
          complimentary: true,
        },
      });
      if (!company) throw new NotFoundException('Company not found');
      return work(company);
    });
  }

  private audit(
    actor: RequestUser,
    companyId: string,
    action:
      | 'platform_config_draft_set'
      | 'platform_config_draft_reset'
      | 'platform_config_publish'
      | 'platform_config_rollback'
      | 'platform_config_export'
      | 'platform_config_import',
    entityType: string,
    entityId: string,
    change: { before: unknown; after: unknown },
  ) {
    return this.platformAudit.logPlatformAction({
      userId: actor.id,
      adminEmail: actor.email,
      companyId,
      action,
      entityType,
      entityId,
      oldValues: { value: change.before },
      extra: { after: change.after },
    });
  }
}
