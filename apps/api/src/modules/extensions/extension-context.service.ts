import { Injectable, NotFoundException } from '@nestjs/common';
import { Prisma, TenantExtension } from '@prisma/client';
import { releaseInfo } from '../../common/config/config-compatibility';
import { ConfigResolverService, requireTenantCompanyId } from '../../common/config/config-resolver.service';
import { MODULE_KEYS, MODULE_REGISTRY, MODULE_REGISTRY_VERSION } from '../../common/config/module-registry';
import { ModuleRegistryService } from '../../common/config/module-registry.service';
import { entitledTo, loadGrantedFeatures } from '../../common/plans/feature-grants';
import { PrismaService } from '../../prisma/prisma.service';
import type { ExtensionManifest } from './manifest/extension-manifest.schema';
import {
  ExtensionDataUsage,
  ExtensionOperationKind,
  ModuleAvailability,
  ValidationContext,
} from './manifest/extension-manifest.validator';
import type { RegistryKind } from './manifest/extension-registry';

export type Db = Prisma.TransactionClient | PrismaService;

export type InstalledExtension = TenantExtension & {
  activeVersion: { id: string; version: string; manifest: Prisma.JsonValue } | null;
  versions: { version: string; manifestHash: string }[];
};

/**
 * What a manifest is validated against, read for the company of the current
 * request only (TenantContext; RLS scopes every query to it as well).
 */
@Injectable()
export class ExtensionContextService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly resolver: ConfigResolverService,
    private readonly registry: ModuleRegistryService,
  ) {}

  companyId(): string {
    return requireTenantCompanyId();
  }

  release(): ValidationContext['release'] {
    const info = releaseInfo();
    return { appVersion: info.appVersion, configSchemaVersion: info.configSchema.writes, moduleRegistryVersion: MODULE_REGISTRY_VERSION };
  }

  /**
   * Which modules this company can use, from its *published* configuration and its
   * plan. Drafts are never consulted: an extension cannot rely on a module that has
   * not been published as enabled.
   */
  async moduleAvailability(): Promise<ModuleAvailability> {
    const companyId = this.companyId();
    const [config, company, grants] = await Promise.all([
      this.resolver.resolve(),
      this.prisma.company.findUnique({ where: { id: companyId }, select: { subscriptionPlan: true } }),
      loadGrantedFeatures(this.prisma, companyId),
    ]);
    if (!company) throw new NotFoundException('Company not found');
    const out: ModuleAvailability = {};
    for (const key of MODULE_KEYS) {
      const mod = MODULE_REGISTRY[key];
      if (!this.registry.isEnabledInConfig(key, config)) out[key] = { enabled: false, reason: 'disabled in the published configuration' };
      else if (mod.planGate && !entitledTo(company.subscriptionPlan, mod.planGate, grants)) out[key] = { enabled: false, reason: 'not included in the subscription plan' };
      else out[key] = { enabled: true };
    }
    return out;
  }

  find(extensionId: string, db: Db = this.prisma): Promise<InstalledExtension | null> {
    return db.tenantExtension.findUnique({
      where: { companyId_extensionId: { companyId: this.companyId(), extensionId } },
      include: {
        activeVersion: { select: { id: true, version: true, manifest: true } },
        versions: { select: { version: true, manifestHash: true } },
      },
    });
  }

  async get(extensionId: string, db: Db = this.prisma): Promise<InstalledExtension> {
    const found = await this.find(extensionId, db);
    if (!found) throw new NotFoundException(`Extension "${extensionId}" is not installed in this company`);
    return found;
  }

  /** Slots held by every installed extension of this company. */
  async reserved(db: Db = this.prisma) {
    const rows = await db.extensionRegistryEntry.findMany({
      where: { companyId: this.companyId() },
      select: { kind: true, key: true, tenantExtension: { select: { extensionId: true } } },
    });
    return rows.map((r) => ({ kind: r.kind as RegistryKind, key: r.key, extensionId: r.tenantExtension.extensionId }));
  }

  /** What the extension's records hold: counts, fields with values and workflow states in use, per entity. */
  async usage(tenantExtensionId: string, db: Db = this.prisma): Promise<ExtensionDataUsage> {
    const counts = await db.extensionRecord.groupBy({
      by: ['entityKey'],
      where: { tenantExtensionId },
      _count: { _all: true },
    });
    const usage: ExtensionDataUsage = {};
    for (const row of counts) usage[row.entityKey] = { records: row._count._all, fieldsInUse: [], statesInUse: [] };
    if (!counts.length) return usage;

    const fields = await db.$queryRaw<{ entity_key: string; field: string }[]>`
      SELECT DISTINCT r.entity_key, k.field
      FROM extension_records r, jsonb_object_keys(r.data) AS k(field)
      WHERE r.tenant_extension_id = ${tenantExtensionId}::uuid`;
    for (const row of fields) usage[row.entity_key]?.fieldsInUse.push(row.field);

    const states = await db.extensionRecord.findMany({
      where: { tenantExtensionId, state: { not: null } },
      distinct: ['entityKey', 'state'],
      select: { entityKey: true, state: true },
    });
    for (const row of states) if (row.state) usage[row.entityKey]?.statesInUse.push(row.state);
    return usage;
  }

  /** The full validation context for one operation, read inside `db` (the lifecycle transaction). */
  async validationContext(operation: ExtensionOperationKind, extensionId: string | null, db: Db = this.prisma): Promise<ValidationContext> {
    const [modules, reserved, current] = await Promise.all([
      this.moduleAvailability(),
      this.reserved(db),
      extensionId ? this.find(extensionId, db) : Promise.resolve(null),
    ]);
    return {
      operation,
      release: this.release(),
      modules,
      reserved,
      current: current
        ? {
            extensionId: current.extensionId,
            status: current.status,
            version: current.activeVersion?.version ?? null,
            manifest: (current.activeVersion?.manifest as unknown as ExtensionManifest) ?? null,
            storedVersions: current.versions.map((v) => ({ version: v.version, hash: v.manifestHash })),
          }
        : null,
      usage: current && operation !== 'install' ? await this.usage(current.id, db) : undefined,
    };
  }
}
