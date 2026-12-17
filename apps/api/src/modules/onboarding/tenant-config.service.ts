import { BadRequestException, ConflictException, ForbiddenException, Injectable, NotFoundException } from '@nestjs/common';
import { AuditAction, DocumentSeriesRestart, Prisma, TemplateInstallStatus } from '@prisma/client';
import { ConfigDraftService, DraftRevisionConflictException } from '../../common/config/config-draft.service';
import { ConfigPublishService } from '../../common/config/config-publish.service';
import { readSnapshot } from '../../common/config/config-compatibility';
import { compileSnapshot, ConfigVersionConflictException, diffSnapshots, type DraftRow, type PublishedSnapshot } from '../../common/config/config-snapshot';
import { BUSINESS_TEMPLATES, templateImport, type BusinessTemplate } from '../../common/config/config-transfer';
import { MODULE_REGISTRY, isModuleKey, type ModuleKey } from '../../common/config/module-registry';
import { ModuleRegistryService } from '../../common/config/module-registry.service';
import { entitledTo, loadGrantedFeatures } from '../../common/plans/feature-grants';
import type { RequestUser } from '../../common/types/request-user';
import { requireCompanyId } from '../../common/utils/shop-scope';
import { BUSINESS_TEMPLATE_KEY } from '../../common/business-template';
import { PrismaService } from '../../prisma/prisma.service';
import { AuditService } from '../audit/audit.service';
import { ImportQuotaService } from '../data-import/import-quota.service';
import { DOCUMENT_SERIES_MODULES } from '../document-series/document-series.constants';
import { DocumentSeriesService } from '../document-series/document-series.service';

export class TemplateVersionConflictException extends ConflictException {
  constructor(key: string, requested: number, current: number) {
    super({ code: 'TEMPLATE_VERSION_CONFLICT', message: `Template "${key}" is now at version ${current}; you previewed version ${requested}. Review the new version before installing.`, details: { requested, current } });
  }
}

const jsonEqual = (a: unknown, b: unknown) => JSON.stringify(a ?? {}) === JSON.stringify(b ?? {});

/**
 * The tenant's own path to its business config during onboarding: module
 * toggles and industry templates go into the drafts through ConfigDraftService
 * and ConfigPublishService, and nothing is live until the tenant previews and
 * publishes. Templates never silently overwrite: a draft the tenant already
 * changed is listed as a conflict and needs explicit confirmation.
 */
@Injectable()
export class TenantConfigService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly drafts: ConfigDraftService,
    private readonly publisher: ConfigPublishService,
    private readonly registry: ModuleRegistryService,
    private readonly series: DocumentSeriesService,
    private readonly quotas: ImportQuotaService,
    private readonly audit: AuditService,
  ) {}

  private template(key: string): BusinessTemplate {
    const template = BUSINESS_TEMPLATES.find((t) => t.key === key);
    if (!template) throw new NotFoundException({ code: 'TEMPLATE_NOT_FOUND', message: `Template "${key}" not found` });
    return template;
  }

  private async activeSnapshot(companyId: string): Promise<{ version: number; snapshot: PublishedSnapshot | null }> {
    const active = await this.publisher.activeVersion(companyId);
    if (!active) return { version: 0, snapshot: null };
    try {
      return { version: active.version, snapshot: readSnapshot(active.snapshot).snapshot };
    } catch {
      return { version: active.version, snapshot: null };
    }
  }

  /** Modules with their draft and live state, and the compiled draft preview. */
  async overview(user: RequestUser) {
    const companyId = requireCompanyId(user);
    const [rows, preview, company, grants] = await Promise.all([
      this.drafts.list(companyId),
      this.publisher.compileDraft(companyId),
      this.prisma.company.findUnique({ where: { id: companyId }, select: { subscriptionPlan: true } }),
      loadGrantedFeatures(this.prisma, companyId),
    ]);
    const { snapshot } = await this.activeSnapshot(companyId);
    return {
      activeVersion: preview.baseVersion,
      modules: this.registry.all().map((mod) => {
        const draft = rows.find((r) => r.moduleKey === mod.key && r.shopId === null);
        return {
          key: mod.key,
          label: mod.label,
          description: mod.description,
          sidebarSection: mod.sidebarSection,
          app: mod.app,
          alsoInApps: mod.alsoInApps,
          alwaysEnabled: mod.alwaysEnabled,
          dependsOn: mod.dependsOn,
          planGate: mod.planGate,
          planLocked: mod.planGate !== null && !entitledTo(company!.subscriptionPlan, mod.planGate, grants),
          liveEnabled: snapshot ? snapshot.company[mod.key]?.enabled ?? mod.defaultEnabled : mod.defaultEnabled,
          draftEnabled: preview.snapshot.company[mod.key]?.enabled ?? mod.defaultEnabled,
          draft: draft ? { id: draft.id, enabled: draft.enabled, revision: draft.revision, updatedAt: draft.updatedAt } : null,
        };
      }),
      issues: preview.issues,
      changes: preview.changes,
      hasUnpublishedChanges: preview.changes.length > 0,
    };
  }

  async setModule(user: RequestUser, key: string, body: { enabled: boolean | null; revision?: number }) {
    const companyId = requireCompanyId(user);
    if (!isModuleKey(key)) throw new BadRequestException({ code: 'UNKNOWN_MODULE', message: `Unknown module "${key}"` });
    const definition = MODULE_REGISTRY[key];
    if (definition.alwaysEnabled && body.enabled === false) throw new BadRequestException({ code: 'MODULE_ALWAYS_ENABLED', message: `${definition.label} cannot be turned off` });
    const existing = await this.prisma.tenantModuleConfig.findFirst({ where: { companyId, shopId: null, moduleKey: key } });
    let row;
    if (!existing) {
      if (body.revision !== undefined) throw new DraftRevisionConflictException(body.revision, 0);
      row = await this.drafts.create({ companyId, moduleKey: key, enabled: body.enabled, actorId: user.id });
    } else {
      if (body.revision === undefined) throw new DraftRevisionConflictException(0, existing.revision);
      row = await this.drafts.update({ companyId, id: existing.id, expectedRevision: body.revision, enabled: body.enabled, actorId: user.id });
    }
    await this.audit.log({ companyId, userId: user.id, action: AuditAction.UPDATE, entityType: 'TenantModuleConfig', entityId: row.id, oldValues: { moduleKey: key, enabled: existing?.enabled ?? null }, newValues: { moduleKey: key, enabled: row.enabled, draft: true }, metadata: { source: 'onboarding' } });
    return { id: row.id, moduleKey: key, enabled: row.enabled, revision: row.revision };
  }

  async preview(user: RequestUser) {
    return this.publisher.compileDraft(requireCompanyId(user));
  }

  /** Every template with what it contains and its state for this tenant. */
  async templates(user: RequestUser) {
    const companyId = requireCompanyId(user);
    const [installs, company, grants, quota] = await Promise.all([
      this.prisma.tenantTemplateInstallation.findMany({ where: { companyId }, orderBy: { installedAt: 'desc' } }),
      this.prisma.company.findUnique({ where: { id: companyId }, select: { subscriptionPlan: true } }),
      loadGrantedFeatures(this.prisma, companyId),
      this.quotas.limits(companyId),
    ]);
    return {
      templatesAllowed: quota.limits.templates,
      templates: BUSINESS_TEMPLATES.map((t) => {
        const latest = installs.find((i) => i.templateKey === t.key);
        const enabled = Object.entries(t.configuration.modules).filter(([, m]) => m.enabled).map(([k]) => k);
        return {
          key: t.key,
          version: t.version,
          ...t.metadata,
          modules: t.configuration.modules,
          supportedModules: enabled.map((k) => ({ key: k, label: isModuleKey(k) ? MODULE_REGISTRY[k].label : k })),
          planLockedModules: enabled.filter((k) => isModuleKey(k) && MODULE_REGISTRY[k].planGate !== null && !entitledTo(company!.subscriptionPlan, MODULE_REGISTRY[k].planGate!, grants)),
          catalog: t.catalog ?? null,
          installation: latest
            ? { id: latest.id, version: latest.templateVersion, status: latest.status, installedAt: latest.installedAt, publishedAt: latest.publishedAt, upgradeAvailable: latest.templateVersion < t.version }
            : null,
        };
      }),
      history: installs.slice(0, 20),
    };
  }

  /**
   * What installing the template would change: the drafts it overwrites
   * (conflicts), the resulting diff against the live config, plan-locked
   * modules and numbering defaults. Writes nothing.
   */
  async previewTemplate(user: RequestUser, key: string) {
    const companyId = requireCompanyId(user);
    const template = this.template(key);
    const incoming = templateImport(template).modules;
    const [rows, shops, fields, company, grants, seriesRows] = await Promise.all([
      this.prisma.tenantModuleConfig.findMany({ where: { companyId }, select: { shopId: true, moduleKey: true, enabled: true, config: true, revision: true } }),
      this.prisma.shop.findMany({ where: { companyId }, select: { id: true } }),
      this.prisma.customFieldDefinition.findMany({ where: { companyId, archivedAt: null } }),
      this.prisma.company.findUnique({ where: { id: companyId }, select: { subscriptionPlan: true } }),
      loadGrantedFeatures(this.prisma, companyId),
      this.prisma.documentSeriesConfig.findMany({ where: { companyId, shopId: null }, select: { docType: true, prefix: true, restartPeriod: true, padWidth: true } }),
    ]);
    const { version, snapshot } = await this.activeSnapshot(companyId);
    const conflicts = incoming
      .map((row) => {
        const current = rows.find((r) => r.shopId === null && r.moduleKey === row.moduleKey);
        if (!current) return null;
        const differs = current.enabled !== row.enabled || (Object.keys(row.config ?? {}).length > 0 && !jsonEqual(current.config, row.config));
        return differs ? { moduleKey: row.moduleKey, label: isModuleKey(row.moduleKey) ? MODULE_REGISTRY[row.moduleKey].label : row.moduleKey, current: { enabled: current.enabled, config: current.config }, template: { enabled: row.enabled, config: row.config } } : null;
      })
      .filter((c): c is NonNullable<typeof c> => c !== null);
    const merged: DraftRow[] = [
      ...rows.filter((r) => r.shopId !== null || !incoming.some((i) => i.moduleKey === r.moduleKey)).map((r) => ({ shopId: r.shopId, moduleKey: r.moduleKey, enabled: r.enabled, config: r.config })),
      ...incoming.map((r) => {
        const current = rows.find((x) => x.shopId === null && x.moduleKey === r.moduleKey);
        return { ...r, config: Object.keys(r.config ?? {}).length ? r.config : current?.config ?? {} };
      }),
    ];
    const compiled = compileSnapshot(merged, new Set(shops.map((s) => s.id)), version + 1, fields);
    const numbering = Object.entries(template.catalog?.numbering ?? {}).map(([docType, def]) => {
      const builtIn = DOCUMENT_SERIES_MODULES.find((m) => m.docType === docType);
      const current = seriesRows.find((r) => r.docType === docType);
      const customized = !!current && !!builtIn && (current.prefix !== builtIn.defaultPrefix || current.restartPeriod !== builtIn.defaultRestartPeriod || current.padWidth !== builtIn.defaultPadWidth);
      return { docType, label: builtIn?.moduleLabel ?? docType, current: current?.prefix ?? builtIn?.defaultPrefix ?? null, template: def.prefix, restartPeriod: def.restartPeriod ?? 'NONE', willApply: !customized, customized };
    });
    const enabled = incoming.filter((r) => r.enabled).map((r) => r.moduleKey);
    return {
      template: { key: template.key, version: template.version, ...template.metadata, catalog: template.catalog ?? null },
      baseVersion: version,
      conflicts,
      changes: diffSnapshots(snapshot, compiled.snapshot),
      issues: compiled.issues,
      planLockedModules: enabled.filter((k) => isModuleKey(k) && MODULE_REGISTRY[k].planGate !== null && !entitledTo(company!.subscriptionPlan, MODULE_REGISTRY[k].planGate!, grants)),
      requiredModules: template.catalog?.requiredModules ?? [],
      numbering,
    };
  }

  /** Loads the template into the drafts (never publishes) and records the installation. */
  async installTemplate(user: RequestUser, key: string, body: { templateVersion: number; expectedBaseVersion: number; confirmOverwrite?: boolean; reinstall?: boolean }) {
    const companyId = requireCompanyId(user);
    const template = this.template(key);
    const { limits } = await this.quotas.limits(companyId);
    if (!limits.templates) throw new ForbiddenException({ code: 'TEMPLATES_NOT_IN_PLAN', message: 'Industry templates are not included in your plan' });
    if (body.templateVersion !== template.version) throw new TemplateVersionConflictException(key, body.templateVersion, template.version);
    const preview = await this.previewTemplate(user, key);
    if (preview.baseVersion !== body.expectedBaseVersion) throw new ConfigVersionConflictException(body.expectedBaseVersion, preview.baseVersion);
    if (preview.issues.length) throw new ConflictException({ code: 'TEMPLATE_INVALID_FOR_TENANT', message: preview.issues[0].message, details: { issues: preview.issues } });
    const published = await this.prisma.tenantTemplateInstallation.findFirst({ where: { companyId, templateKey: key, templateVersion: template.version, status: TemplateInstallStatus.PUBLISHED } });
    if (published && !body.reinstall) {
      throw new ConflictException({ code: 'TEMPLATE_ALREADY_INSTALLED', message: `Version ${template.version} of this template is already installed. Reinstall it explicitly to reapply it.`, details: { installationId: published.id } });
    }
    if (preview.conflicts.length && !body.confirmOverwrite) {
      throw new ConflictException({ code: 'TEMPLATE_OVERWRITE_CONFIRMATION_REQUIRED', message: `The template would change ${preview.conflicts.length} module setting(s) you already chose. Review them and confirm to overwrite.`, details: { conflicts: preview.conflicts } });
    }
    const compiled = await this.publisher.importDrafts({ companyId, draft: templateImport(template), actorId: user.id });
    const installation = await this.prisma.$transaction(async (tx) => {
      await tx.tenantTemplateInstallation.updateMany({ where: { companyId, status: TemplateInstallStatus.DRAFTED }, data: { status: TemplateInstallStatus.SUPERSEDED } });
      return tx.tenantTemplateInstallation.create({
        data: { companyId, templateKey: key, templateVersion: template.version, status: TemplateInstallStatus.DRAFTED, baseConfigVersion: preview.baseVersion, changes: preview.changes.slice(0, 500) as unknown as Prisma.InputJsonValue, installedBy: user.id },
      });
    });
    await this.audit.log({
      companyId,
      userId: user.id,
      action: AuditAction.TEMPLATE_INSTALLED,
      entityType: 'TenantTemplateInstallation',
      entityId: installation.id,
      oldValues: { baseConfigVersion: preview.baseVersion },
      newValues: { templateKey: key, templateVersion: template.version, overwritten: preview.conflicts.map((c) => c.moduleKey), changeCount: preview.changes.length, reinstall: !!published },
    });
    return { installation, preview: compiled, conflictsOverwritten: preview.conflicts.map((c) => c.moduleKey) };
  }

  /**
   * Publishes the drafts as a new config version. Templates loaded since the
   * last publish become PUBLISHED; with applyNumbering, their numbering defaults
   * are applied to document series the tenant has not customised.
   */
  async publish(user: RequestUser, body: { expectedBaseVersion: number; note?: string; applyNumbering?: boolean }) {
    const companyId = requireCompanyId(user);
    const result = await this.publisher.publish({ companyId, expectedBaseVersion: body.expectedBaseVersion, actorId: user.id, note: body.note ?? 'Published during onboarding' });
    const drafted = await this.prisma.tenantTemplateInstallation.findMany({ where: { companyId, status: TemplateInstallStatus.DRAFTED } });
    if (drafted.length) {
      await this.prisma.tenantTemplateInstallation.updateMany({ where: { id: { in: drafted.map((d) => d.id) } }, data: { status: TemplateInstallStatus.PUBLISHED, publishedBy: user.id, publishedAt: new Date(), publishedConfigVersion: result.version.version } });
    }
    let numbering: { applied: string[]; kept: string[] } = { applied: [], kept: [] };
    const latest = drafted.sort((a, b) => b.installedAt.getTime() - a.installedAt.getTime())[0];
    if (body.applyNumbering && latest) numbering = await this.applyNumbering(user, latest.templateKey);
    // The published template becomes the company's business template (the Guest house one switches on its till and import rules).
    if (latest) await this.prisma.companySetting.upsert({ where: { companyId_key: { companyId, key: BUSINESS_TEMPLATE_KEY } }, create: { companyId, key: BUSINESS_TEMPLATE_KEY, value: latest.templateKey }, update: { value: latest.templateKey } });
    for (const d of drafted) {
      await this.audit.log({ companyId, userId: user.id, action: AuditAction.TEMPLATE_PUBLISHED, entityType: 'TenantTemplateInstallation', entityId: d.id, newValues: { templateKey: d.templateKey, templateVersion: d.templateVersion, configVersion: result.version.version, numberingApplied: numbering.applied } });
    }
    return { version: result.version.version, changes: result.changes, templatesPublished: drafted.map((d) => d.templateKey), numbering };
  }

  private async applyNumbering(user: RequestUser, templateKey: string) {
    const template = this.template(templateKey);
    const preview = await this.previewTemplate(user, templateKey);
    const rows = preview.numbering.filter((n) => n.willApply).map((n) => {
      const def = template.catalog!.numbering[n.docType];
      return { docType: n.docType, prefix: def.prefix, restartPeriod: (def.restartPeriod ?? 'NONE') as DocumentSeriesRestart, ...(def.padWidth ? { padWidth: def.padWidth } : {}) };
    });
    if (rows.length) await this.series.updateCompanyDefaults(user, rows);
    return { applied: rows.map((r) => r.docType), kept: preview.numbering.filter((n) => !n.willApply).map((n) => n.docType) };
  }

  /** Whether the modules a template requires are enabled in the live config. */
  async liveModuleState(companyId: string): Promise<Map<ModuleKey, boolean>> {
    const { snapshot } = await this.activeSnapshot(companyId);
    return new Map(this.registry.all().map((m) => [m.key, snapshot ? snapshot.company[m.key]?.enabled ?? m.defaultEnabled : m.defaultEnabled]));
  }
}
