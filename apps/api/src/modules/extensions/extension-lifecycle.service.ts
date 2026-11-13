import { Injectable, NotFoundException } from '@nestjs/common';
import { ExtensionOperation, ExtensionOperationOutcome, ExtensionStatus, Prisma } from '@prisma/client';
import type { RequestUser } from '../../common/types/request-user';
import { PrismaService } from '../../prisma/prisma.service';
import { ExtensionAuditInput, ExtensionAuditService } from './extension-audit.service';
import { Db, ExtensionContextService, InstalledExtension } from './extension-context.service';
import { ExtensionStateException, ExtensionValidationException } from './extension-errors';
import type { ExtensionManifest } from './manifest/extension-manifest.schema';
import { ModuleAvailability, ValidationReport, validateManifest } from './manifest/extension-manifest.validator';
import { registryEntries } from './manifest/extension-registry';

type Tx = Prisma.TransactionClient;

export type UninstallBlocker = { code: 'EXTENSION_ENABLED' | 'DEPENDENT_DATA'; message: string; entity?: string; records?: number };
export type UninstallPreview = {
  extensionId: string;
  safe: boolean;
  blockers: UninstallBlocker[];
  /** Identifiers freed by the uninstall, per kind. */
  releases: Record<string, number>;
  /** History kept after the uninstall. */
  keeps: { versions: number; auditEvents: number };
};

const json = (value: unknown) => JSON.parse(JSON.stringify(value)) as Prisma.InputJsonValue;

/** A validation report without the parsed manifest (the caller sent it). */
function publicReport(report: ValidationReport): Omit<ValidationReport, 'manifest'> {
  const { manifest: _manifest, ...rest } = report;
  return rest;
}

/**
 * Tenant-scoped extension lifecycle (#196): install, enable, disable, upgrade,
 * rollback and uninstall. Each mutation is one transaction holding a per-company
 * advisory lock, re-validates inside it, and records its audit event in it, so a
 * failure leaves the previous state, version and identifiers exactly as they were.
 */
@Injectable()
export class ExtensionLifecycleService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly context: ExtensionContextService,
    private readonly audit: ExtensionAuditService,
  ) {}

  private async lock(tx: Tx) {
    const key = `tenant-extensions:${this.context.companyId()}`;
    await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtext(${key}))`;
  }

  // ─── Reads ────────────────────────────────────────────────────────────────

  async list() {
    const [rows, modules] = await Promise.all([
      this.prisma.tenantExtension.findMany({
        where: { companyId: this.context.companyId() },
        include: { activeVersion: { select: { version: true, manifest: true } } },
        orderBy: [{ name: 'asc' }],
      }),
      this.context.moduleAvailability(),
    ]);
    return rows.map((row) => this.summary(row, modules));
  }

  async detail(extensionId: string) {
    const ext = await this.context.get(extensionId);
    const [row, versions, entries, usage, modules] = await Promise.all([
      this.prisma.tenantExtension.findUniqueOrThrow({ where: { id: ext.id }, include: { activeVersion: { select: { version: true, manifest: true } } } }),
      this.prisma.extensionManifestVersion.findMany({
        where: { tenantExtensionId: ext.id },
        select: { id: true, version: true, manifestHash: true, manifestSchemaVersion: true, appVersion: true, compatibility: true, createdAt: true, createdBy: true },
        orderBy: { createdAt: 'desc' },
      }),
      this.prisma.extensionRegistryEntry.findMany({ where: { tenantExtensionId: ext.id }, select: { kind: true, key: true }, orderBy: [{ kind: 'asc' }, { key: 'asc' }] }),
      this.context.usage(ext.id),
      this.context.moduleAvailability(),
    ]);
    return {
      ...this.summary(row, modules),
      manifest: row.activeVersion?.manifest ?? null,
      versions: versions.map((v) => ({ ...v, active: v.id === row.activeVersionId })),
      registry: entries,
      usage,
    };
  }

  /** How an installed extension fits the tenant and release now, for the list and details. */
  private summary(
    row: { id: string; extensionId: string; name: string; publisher: string; status: ExtensionStatus; installedAt: Date; updatedAt: Date; enabledAt: Date | null; uninstalledAt: Date | null; activeVersion: { version: string; manifest: Prisma.JsonValue } | null },
    modules: ModuleAvailability,
  ) {
    const manifest = row.activeVersion?.manifest as unknown as ExtensionManifest | undefined;
    const check = manifest
      ? validateManifest(manifest, { operation: 'enable', release: this.context.release(), modules, reserved: [], current: null })
      : null;
    return {
      id: row.id,
      extensionId: row.extensionId,
      name: row.name,
      publisher: row.publisher,
      description: manifest?.description ?? null,
      version: row.activeVersion?.version ?? null,
      status: row.status,
      requiredModules: manifest?.requiredModules ?? [],
      compatibility: check
        ? { status: check.errors.length ? 'incompatible' : 'compatible', checks: check.compatibility, issues: check.errors, warnings: check.warnings }
        : null,
      installedAt: row.installedAt,
      updatedAt: row.updatedAt,
      enabledAt: row.enabledAt,
      uninstalledAt: row.uninstalledAt,
    };
  }

  /**
   * Validation preview: what an install (or, for an installed id, an upgrade) of
   * this manifest would report. Writes nothing.
   */
  async validate(raw: unknown) {
    const id = typeof (raw as { id?: unknown } | null)?.id === 'string' ? (raw as { id: string }).id : null;
    const current = id ? await this.context.find(id) : null;
    const operation = current && current.status !== ExtensionStatus.UNINSTALLED ? 'upgrade' : 'install';
    const report = validateManifest(raw, await this.context.validationContext(operation, id));
    return {
      ...publicReport(report),
      installed: current && current.status !== ExtensionStatus.UNINSTALLED ? { status: current.status, version: current.activeVersion?.version ?? null } : null,
    };
  }

  async auditTrail(args: { extensionId?: string; take: number; cursor?: string }) {
    const events = await this.audit.list(args);
    const actorIds = [...new Set(events.map((e) => e.actorId))];
    const users = actorIds.length
      ? await this.prisma.user.findMany({ where: { id: { in: actorIds } }, select: { id: true, name: true, email: true } })
      : [];
    const byId = new Map(users.map((u) => [u.id, u]));
    return events.map((e) => ({ ...e, actor: byId.get(e.actorId) ?? null }));
  }

  // ─── Mutations ────────────────────────────────────────────────────────────

  async install(raw: unknown, actor: RequestUser) {
    const id = typeof (raw as { id?: unknown } | null)?.id === 'string' ? (raw as { id: string }).id : null;
    return this.guarded({ extensionId: id ?? '(unknown)', operation: ExtensionOperation.INSTALL, actorId: actor.id }, async (tx, onReject) => {
      const report = validateManifest(raw, await this.context.validationContext('install', id, tx));
      onReject.validation = report;
      if (!report.valid) throw new ExtensionValidationException('The manifest cannot be installed', report.errors, report.compatibility, report.warnings);
      const manifest = report.manifest!;
      const existing = await this.context.find(manifest.id, tx);
      onReject.previousStatus = existing?.status ?? null;

      const now = new Date();
      const ext = existing
        ? await tx.tenantExtension.update({
            where: { id: existing.id },
            data: { name: manifest.name, publisher: manifest.publisher.name, status: ExtensionStatus.INSTALLED, installedAt: now, installedBy: actor.id, updatedBy: actor.id, enabledAt: null, uninstalledAt: null },
          })
        : await tx.tenantExtension.create({
            data: { companyId: this.context.companyId(), extensionId: manifest.id, name: manifest.name, publisher: manifest.publisher.name, status: ExtensionStatus.INSTALLED, installedBy: actor.id, updatedBy: actor.id },
          });
      const version = await this.activate(tx, ext.id, manifest, report, actor);
      return this.succeed(tx, {
        tenantExtensionId: ext.id,
        extensionId: manifest.id,
        extensionVersion: version.version,
        operation: ExtensionOperation.INSTALL,
        previousStatus: existing?.status ?? null,
        newStatus: ExtensionStatus.INSTALLED,
        actorId: actor.id,
        validation: { errors: [], warnings: report.warnings },
        compatibility: report.compatibility,
        detail: { registered: registryEntries(manifest).length },
      });
    });
  }

  async enable(extensionId: string, actor: RequestUser) {
    return this.guarded({ extensionId, operation: ExtensionOperation.ENABLE, actorId: actor.id }, async (tx, onReject) => {
      const ext = await this.context.get(extensionId, tx);
      onReject.tenantExtensionId = ext.id;
      onReject.previousStatus = ext.status;
      onReject.extensionVersion = ext.activeVersion?.version ?? null;
      if (ext.status !== ExtensionStatus.INSTALLED && ext.status !== ExtensionStatus.DISABLED) {
        throw new ExtensionStateException(`"${extensionId}" is ${ext.status.toLowerCase()}; only an installed or disabled extension can be enabled`);
      }
      // The tenant's modules or the release may have changed since install.
      const report = validateManifest(ext.activeVersion!.manifest, await this.context.validationContext('enable', extensionId, tx));
      onReject.validation = report;
      if (!report.valid) throw new ExtensionValidationException(`"${extensionId}" cannot be enabled`, report.errors, report.compatibility, report.warnings);
      await tx.tenantExtension.update({ where: { id: ext.id }, data: { status: ExtensionStatus.ENABLED, enabledAt: new Date(), updatedBy: actor.id } });
      return this.succeed(tx, {
        tenantExtensionId: ext.id,
        extensionId,
        extensionVersion: ext.activeVersion!.version,
        operation: ExtensionOperation.ENABLE,
        previousStatus: ext.status,
        newStatus: ExtensionStatus.ENABLED,
        actorId: actor.id,
        compatibility: report.compatibility,
      });
    });
  }

  async disable(extensionId: string, actor: RequestUser) {
    return this.guarded({ extensionId, operation: ExtensionOperation.DISABLE, actorId: actor.id }, async (tx, onReject) => {
      const ext = await this.context.get(extensionId, tx);
      onReject.tenantExtensionId = ext.id;
      onReject.previousStatus = ext.status;
      if (ext.status !== ExtensionStatus.ENABLED) {
        throw new ExtensionStateException(`"${extensionId}" is ${ext.status.toLowerCase()}; only an enabled extension can be disabled`);
      }
      await tx.tenantExtension.update({ where: { id: ext.id }, data: { status: ExtensionStatus.DISABLED, enabledAt: null, updatedBy: actor.id } });
      return this.succeed(tx, {
        tenantExtensionId: ext.id,
        extensionId,
        extensionVersion: ext.activeVersion?.version ?? null,
        operation: ExtensionOperation.DISABLE,
        previousStatus: ext.status,
        newStatus: ExtensionStatus.DISABLED,
        actorId: actor.id,
      });
    });
  }

  async upgrade(extensionId: string, raw: unknown, actor: RequestUser) {
    return this.guarded({ extensionId, operation: ExtensionOperation.UPGRADE, actorId: actor.id }, async (tx, onReject) => {
      const ext = await this.installed(extensionId, tx);
      onReject.tenantExtensionId = ext.id;
      onReject.previousStatus = ext.status;
      onReject.referenceVersion = ext.activeVersion?.version ?? null;
      const report = validateManifest(raw, await this.context.validationContext('upgrade', extensionId, tx));
      onReject.validation = report;
      onReject.extensionVersion = report.version;
      if (!report.valid) {
        throw new ExtensionValidationException(`The upgrade was refused; version ${ext.activeVersion?.version} stays active`, report.errors, report.compatibility, report.warnings);
      }
      return this.swap(tx, ext, report, actor, ExtensionOperation.UPGRADE);
    });
  }

  /** Re-activates a version this tenant installed before, through the same checks as an upgrade. */
  async rollback(extensionId: string, version: string, actor: RequestUser) {
    return this.guarded({ extensionId, operation: ExtensionOperation.ROLLBACK, actorId: actor.id, extensionVersion: version }, async (tx, onReject) => {
      const ext = await this.installed(extensionId, tx);
      onReject.tenantExtensionId = ext.id;
      onReject.previousStatus = ext.status;
      onReject.referenceVersion = ext.activeVersion?.version ?? null;
      const target = await tx.extensionManifestVersion.findUnique({ where: { tenantExtensionId_version: { tenantExtensionId: ext.id, version } } });
      if (!target) throw new NotFoundException(`Version ${version} of "${extensionId}" was never installed in this company`);
      if (target.id === ext.activeVersionId) throw new ExtensionStateException(`Version ${version} is already active`);
      const report = validateManifest(target.manifest, await this.context.validationContext('rollback', extensionId, tx));
      onReject.validation = report;
      if (!report.valid) {
        throw new ExtensionValidationException(`Version ${version} cannot be restored; version ${ext.activeVersion?.version} stays active`, report.errors, report.compatibility, report.warnings);
      }
      return this.swap(tx, ext, report, actor, ExtensionOperation.ROLLBACK);
    });
  }

  async uninstallPreview(extensionId: string, db: Db = this.prisma): Promise<UninstallPreview> {
    const ext = await this.installed(extensionId, db);
    const [usage, entries, versions, auditEvents] = await Promise.all([
      this.context.usage(ext.id, db),
      db.extensionRegistryEntry.groupBy({ by: ['kind'], where: { tenantExtensionId: ext.id }, _count: { _all: true } }),
      db.extensionManifestVersion.count({ where: { tenantExtensionId: ext.id } }),
      db.extensionAuditEvent.count({ where: { tenantExtensionId: ext.id } }),
    ]);
    const blockers: UninstallBlocker[] = [];
    if (ext.status === ExtensionStatus.ENABLED) blockers.push({ code: 'EXTENSION_ENABLED', message: 'Disable the extension before uninstalling it' });
    for (const [entity, use] of Object.entries(usage)) {
      if (use.records > 0) {
        blockers.push({ code: 'DEPENDENT_DATA', entity, records: use.records, message: `${use.records} ${entity} record(s) would be orphaned. Delete them first` });
      }
    }
    return {
      extensionId,
      safe: blockers.length === 0,
      blockers,
      releases: Object.fromEntries(entries.map((e) => [e.kind, e._count._all])),
      keeps: { versions, auditEvents },
    };
  }

  async uninstall(extensionId: string, actor: RequestUser) {
    return this.guarded({ extensionId, operation: ExtensionOperation.UNINSTALL, actorId: actor.id }, async (tx, onReject) => {
      const ext = await this.installed(extensionId, tx);
      onReject.tenantExtensionId = ext.id;
      onReject.previousStatus = ext.status;
      onReject.extensionVersion = ext.activeVersion?.version ?? null;
      const preview = await this.uninstallPreview(extensionId, tx);
      if (!preview.safe) {
        onReject.detail = { blockers: preview.blockers };
        throw new ExtensionStateException(`"${extensionId}" cannot be uninstalled safely`, 'EXTENSION_UNINSTALL_BLOCKED', { blockers: preview.blockers });
      }
      await tx.extensionRegistryEntry.deleteMany({ where: { tenantExtensionId: ext.id } });
      await tx.tenantExtension.update({
        where: { id: ext.id },
        data: { status: ExtensionStatus.UNINSTALLED, uninstalledAt: new Date(), enabledAt: null, updatedBy: actor.id },
      });
      return this.succeed(tx, {
        tenantExtensionId: ext.id,
        extensionId,
        extensionVersion: ext.activeVersion?.version ?? null,
        operation: ExtensionOperation.UNINSTALL,
        previousStatus: ext.status,
        newStatus: ExtensionStatus.UNINSTALLED,
        actorId: actor.id,
        detail: { released: preview.releases },
      });
    });
  }

  // ─── Internals ────────────────────────────────────────────────────────────

  private async installed(extensionId: string, db: Db): Promise<InstalledExtension> {
    const ext = await this.context.get(extensionId, db);
    if (ext.status === ExtensionStatus.UNINSTALLED || !ext.activeVersion) {
      throw new ExtensionStateException(`"${extensionId}" is not installed`, 'EXTENSION_NOT_INSTALLED');
    }
    return ext;
  }

  /** Stores (or reuses) the version, makes it active and registers its identifiers. */
  private async activate(tx: Tx, tenantExtensionId: string, manifest: ExtensionManifest, report: ValidationReport, actor: RequestUser) {
    const version =
      (await tx.extensionManifestVersion.findUnique({ where: { tenantExtensionId_version: { tenantExtensionId, version: manifest.version } } })) ??
      (await tx.extensionManifestVersion.create({
        data: {
          companyId: this.context.companyId(),
          tenantExtensionId,
          version: manifest.version,
          manifestSchemaVersion: manifest.manifestSchemaVersion,
          manifest: json(manifest),
          manifestHash: report.manifestHash!,
          validation: json({ errors: report.errors, warnings: report.warnings }),
          compatibility: json(report.compatibility),
          appVersion: this.context.release().appVersion,
          createdBy: actor.id,
        },
      }));
    await tx.extensionRegistryEntry.deleteMany({ where: { tenantExtensionId } });
    await tx.extensionRegistryEntry.createMany({
      data: registryEntries(manifest).map((entry) => ({
        companyId: this.context.companyId(),
        tenantExtensionId,
        manifestVersionId: version.id,
        kind: entry.kind,
        key: entry.key,
        definition: json(entry.definition),
      })),
    });
    await tx.tenantExtension.update({
      where: { id: tenantExtensionId },
      data: { activeVersionId: version.id, name: manifest.name, publisher: manifest.publisher.name, updatedBy: actor.id },
    });
    return version;
  }

  private async swap(tx: Tx, ext: InstalledExtension, report: ValidationReport, actor: RequestUser, operation: ExtensionOperation) {
    const version = await this.activate(tx, ext.id, report.manifest!, report, actor);
    return this.succeed(tx, {
      tenantExtensionId: ext.id,
      extensionId: ext.extensionId,
      extensionVersion: version.version,
      operation,
      previousStatus: ext.status,
      newStatus: ext.status,
      actorId: actor.id,
      referenceVersion: ext.activeVersion?.version ?? null,
      validation: { errors: [], warnings: report.warnings },
      compatibility: report.compatibility,
    });
  }

  private async succeed(tx: Tx, event: Omit<ExtensionAuditInput, 'outcome'>) {
    const audit = await this.audit.record({ ...event, outcome: ExtensionOperationOutcome.SUCCEEDED }, tx);
    return { event, auditEventId: audit.id };
  }

  /**
   * Runs a lifecycle mutation in one locked transaction. A refusal rolls everything
   * back and is then recorded on its own, with what was known when it was refused.
   */
  private async guarded<T extends { event: Omit<ExtensionAuditInput, 'outcome'>; auditEventId: string }>(
    base: Omit<ExtensionAuditInput, 'outcome'>,
    work: (tx: Tx, onReject: Omit<ExtensionAuditInput, 'outcome'>) => Promise<T>,
  ) {
    const onReject: Omit<ExtensionAuditInput, 'outcome'> = { ...base };
    let result: T;
    try {
      result = await this.prisma.$transaction(
        async (tx) => {
          await this.lock(tx);
          return work(tx, onReject);
        },
        { timeout: 20_000 },
      );
    } catch (err) {
      if (err instanceof ExtensionValidationException || err instanceof ExtensionStateException) {
        const validation = onReject.validation as ValidationReport | undefined;
        await this.audit.recordRejection({
          ...onReject,
          validation: validation ? { errors: validation.errors, warnings: validation.warnings } : undefined,
          compatibility: validation?.compatibility,
          detail: onReject.detail ?? { reason: err.message },
        });
      }
      throw err;
    }
    await this.audit.mirror({ ...result.event, outcome: ExtensionOperationOutcome.SUCCEEDED });
    const ext = await this.prisma.tenantExtension.findUnique({ where: { id: result.event.tenantExtensionId! }, include: { activeVersion: { select: { version: true, manifest: true } } } });
    return { ...this.summary(ext!, await this.context.moduleAvailability()), auditEventId: result.auditEventId };
  }
}
