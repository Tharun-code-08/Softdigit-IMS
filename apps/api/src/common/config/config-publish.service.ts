import { Inject, Injectable, Logger, NotFoundException } from '@nestjs/common';
import { AuditAction, ConfigVersion, Prisma } from '@prisma/client';
import type Redis from 'ioredis';
import { AuditService } from '../../modules/audit/audit.service';
import { customFieldHasValues } from './custom-field.service';
import { PrismaService } from '../../prisma/prisma.service';
import { REDIS_CLIENT } from '../cache/redis.provider';
import { readSnapshot, releaseInfo } from './config-compatibility';
import { ConfigResolverService } from './config-resolver.service';
import { SnapshotIncompatibleError } from './snapshot-migrations';
import type { DraftImport } from './config-transfer';
import {
  ConfigChange,
  ConfigIncompatibleException,
  ConfigIssue,
  ConfigValidationException,
  ConfigVersionConflictException,
  DraftRow,
  CustomFieldDraft,
  PublishedSnapshot,
  compileSnapshot,
  customFieldDraftsFromSnapshot,
  diffSnapshots,
  draftsFromSnapshot,
  latestVersionCacheKey,
} from './config-snapshot';

type Db = Prisma.TransactionClient | PrismaService;

export type ConfigPreview = {
  baseVersion: number;
  snapshot: PublishedSnapshot;
  issues: ConfigIssue[];
  changes: ConfigChange[];
};

export type PublishResult = {
  version: ConfigVersion;
  changes: ConfigChange[];
  /** A rollback to a version published under an older release: stored values this release replaced (#202). */
  warnings?: ConfigIssue[];
};

const AUDITED_PATH_LIMIT = 50;

@Injectable()
export class ConfigPublishService {
  private readonly logger = new Logger(ConfigPublishService.name);

  constructor(
    private readonly prisma: PrismaService,
    private readonly audit: AuditService,
    @Inject(REDIS_CLIENT) private readonly redis: Pick<Redis, 'del'>,
    private readonly resolver: ConfigResolverService,
  ) {}

  /** The live version: the highest `version` for the company, or null before the first publish. */
  activeVersion(companyId: string, db: Db = this.prisma): Promise<ConfigVersion | null> {
    return db.configVersion.findFirst({ where: { companyId }, orderBy: { version: 'desc' } });
  }

  /**
   * Loads a validated import into the drafts, and nothing further: it never
   * publishes, so the change still needs a preview and a publish. Takes the publish
   * lock so it cannot land in the middle of a publish or a second import.
   */
  async importDrafts(args: { companyId: string; draft: DraftImport; actorId: string }): Promise<ConfigPreview> {
    const { companyId, draft, actorId } = args;
    await this.prisma.$transaction(async (tx) => {
      await this.takePublishLock(tx, companyId);
      if (draft.mode === 'replace') await this.assertFieldTypesRestorable(tx, companyId, draft.customFields);

      const existing = await tx.tenantModuleConfig.findMany({ where: { companyId, shopId: null } });
      for (const row of draft.modules) {
        const data = { enabled: row.enabled, config: row.config as Prisma.InputJsonValue, updatedBy: actorId };
        const current = existing.find((e) => e.moduleKey === row.moduleKey);
        // Bumping the revision makes anyone mid-edit on the old row get a conflict.
        if (current) {
          await tx.tenantModuleConfig.update({ where: { id: current.id }, data: { ...data, revision: { increment: 1 } } });
        } else {
          await tx.tenantModuleConfig.create({ data: { ...data, companyId, shopId: null, moduleKey: row.moduleKey } });
        }
      }
      if (draft.mode === 'replace') {
        const kept = draft.modules.map((row) => row.moduleKey);
        await tx.tenantModuleConfig.deleteMany({ where: { companyId, shopId: null, moduleKey: { notIn: kept } } });
        await this.restoreCustomFields(tx, companyId, draft.customFields);
      }
    });
    return this.compileDraft(companyId);
  }

  /** Compiles the current drafts without writing anything. */
  async compileDraft(companyId: string): Promise<ConfigPreview> {
    const active = await this.activeVersion(companyId);
    const { snapshot, issues } = await this.compile(this.prisma, companyId, await this.loadDrafts(this.prisma, companyId), active);
    return { baseVersion: active?.version ?? 0, snapshot, issues, changes: diffSnapshots(snapshotForDiff(active), snapshot) };
  }

  async publish(args: {
    companyId: string;
    expectedBaseVersion: number;
    actorId: string;
    note?: string;
  }): Promise<PublishResult> {
    const result = await this.inPublishLock(args.companyId, args.expectedBaseVersion, async (tx, active) => {
      const { snapshot } = await this.compileOrThrow(tx, args.companyId, await this.loadDrafts(tx, args.companyId), active);
      const version = await tx.configVersion.create({
        data: {
          companyId: args.companyId,
          version: snapshot.version,
          schemaVersion: snapshot.schemaVersion,
          snapshot: snapshot as unknown as Prisma.InputJsonValue,
          appVersion: releaseInfo().appVersion,
          changeNote: args.note ?? null,
          publishedBy: args.actorId,
        },
      });
      return { version, changes: diffSnapshots(snapshotForDiff(active), snapshot) };
    });
    await this.afterCommit(args.companyId, args.actorId, args.expectedBaseVersion, result);
    return result;
  }

  /** Publishes a copy of `targetVersion` as a new version and resets the drafts to match it. */
  async rollback(args: {
    companyId: string;
    targetVersion: number;
    expectedBaseVersion: number;
    actorId: string;
    note?: string;
  }): Promise<PublishResult> {
    const result = await this.inPublishLock(args.companyId, args.expectedBaseVersion, async (tx, active) => {
      const target = await tx.configVersion.findUnique({
        where: { companyId_version: { companyId: args.companyId, version: args.targetVersion } },
      });
      if (!target) throw new NotFoundException(`Config version ${args.targetVersion} not found`);

      // A version published under another release is read the way this release
      // reads it: upgraded, with values it no longer accepts replaced (reported back).
      let restored: ReturnType<typeof readSnapshot>;
      try {
        restored = readSnapshot(target.snapshot);
      } catch (err) {
        if (!(err instanceof SnapshotIncompatibleError)) throw err;
        throw new ConfigIncompatibleException(`Version ${target.version} cannot be restored on this release. ${err.message}`);
      }
      const drafts = draftsFromSnapshot(restored.snapshot);
      const fields = customFieldDraftsFromSnapshot(restored.snapshot);
      await this.assertFieldTypesRestorable(tx, args.companyId, fields);
      let snapshot: PublishedSnapshot;
      try {
        ({ snapshot } = await this.compileOrThrow(tx, args.companyId, drafts, active, fields));
      } catch (err) {
        if (!(err instanceof ConfigValidationException)) throw err;
        throw new ConfigIncompatibleException(
          `Version ${target.version} no longer validates on this release. Publish a corrected version from the draft instead.`,
          err.details,
        );
      }
      const version = await tx.configVersion.create({
        data: {
          companyId: args.companyId,
          version: snapshot.version,
          schemaVersion: snapshot.schemaVersion,
          snapshot: snapshot as unknown as Prisma.InputJsonValue,
          appVersion: releaseInfo().appVersion,
          sourceVersion: target.version,
          changeNote: args.note ?? `Rollback to version ${target.version}`,
          publishedBy: args.actorId,
        },
      });

      await tx.tenantModuleConfig.deleteMany({ where: { companyId: args.companyId } });
      await tx.tenantModuleConfig.createMany({
        data: drafts.map((row) => ({
          companyId: args.companyId,
          shopId: row.shopId,
          moduleKey: row.moduleKey,
          enabled: row.enabled,
          config: row.config as Prisma.InputJsonValue,
          updatedBy: args.actorId,
        })),
      });
      await this.restoreCustomFields(tx, args.companyId, fields);
      return {
        version,
        changes: diffSnapshots(snapshotForDiff(active), snapshot),
        ...(restored.report.issues.length ? { warnings: restored.report.issues } : {}),
      };
    });
    await this.afterCommit(args.companyId, args.actorId, args.expectedBaseVersion, result);
    return result;
  }

  /** Structural diff between two published versions; version 0 means registry defaults. */
  async diff(companyId: string, fromVersion: number, toVersion: number): Promise<ConfigChange[]> {
    const load = async (version: number) => {
      if (version === 0) return null;
      const row = await this.prisma.configVersion.findUnique({
        where: { companyId_version: { companyId, version } },
      });
      if (!row) throw new NotFoundException(`Config version ${version} not found`);
      try {
        return readSnapshot(row.snapshot).snapshot;
      } catch (err) {
        if (!(err instanceof SnapshotIncompatibleError)) throw err;
        throw new ConfigIncompatibleException(`Version ${version} cannot be read on this release. ${err.message}`);
      }
    };
    const [from, to] = await Promise.all([load(fromVersion), load(toVersion)]);
    return diffSnapshots(from, to ?? compileSnapshot([], new Set(), 0).snapshot);
  }

  /**
   * Serialises publishes per company with a transaction-scoped advisory lock, then
   * re-checks the base version so a publish built on a stale preview gets a 409.
   */
  private async inPublishLock<T>(
    companyId: string,
    expectedBaseVersion: number,
    work: (tx: Prisma.TransactionClient, active: ConfigVersion | null) => Promise<T>,
  ): Promise<T> {
    try {
      return await this.prisma.$transaction(async (tx) => {
        await this.takePublishLock(tx, companyId);
        const active = await this.activeVersion(companyId, tx);
        const activeVersion = active?.version ?? 0;
        if (activeVersion !== expectedBaseVersion) {
          throw new ConfigVersionConflictException(expectedBaseVersion, activeVersion);
        }
        return work(tx, active);
      });
    } catch (err) {
      // The unique (company_id, version) index is the backstop if the lock is ever bypassed.
      if (err instanceof Prisma.PrismaClientKnownRequestError && err.code === 'P2002') {
        const active = await this.activeVersion(companyId);
        throw new ConfigVersionConflictException(expectedBaseVersion, active?.version ?? 0);
      }
      throw err;
    }
  }

  private async takePublishLock(tx: Prisma.TransactionClient, companyId: string) {
    await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtextextended(${`config_publish:${companyId}`}, 0))`;
  }

  private loadDrafts(db: Db, companyId: string): Promise<DraftRow[]> {
    return db.tenantModuleConfig.findMany({
      where: { companyId },
      select: { shopId: true, moduleKey: true, enabled: true, config: true },
    });
  }

  /** Archived fields stay out of the snapshot: hidden and not validated, with their values kept. */
  private loadCustomFields(db: Db, companyId: string): Promise<CustomFieldDraft[]> {
    return db.customFieldDefinition.findMany({ where: { companyId, archivedAt: null } });
  }

  /** `customFields` overrides the draft definitions; a rollback compiles the target version's. */
  private async compile(db: Db, companyId: string, drafts: DraftRow[], active: ConfigVersion | null, customFields?: CustomFieldDraft[]) {
    const shops = await db.shop.findMany({ where: { companyId }, select: { id: true } });
    const fields = customFields ?? (await this.loadCustomFields(db, companyId));
    const compiled = compileSnapshot(drafts, new Set(shops.map((s) => s.id)), (active?.version ?? 0) + 1, fields);
    return { ...compiled, issues: [...compiled.issues, ...(await this.liveBooksIssues(db, companyId, compiled.snapshot))] };
  }

  /**
   * Once a company's books are active, documents post to them: switching the
   * accounting module off (for the company or any shop) would leave the
   * ledger half-written, so it is refused.
   */
  private async liveBooksIssues(db: Db, companyId: string, snapshot: PublishedSnapshot): Promise<ConfigIssue[]> {
    const offAnywhere =
      snapshot.company.accounting?.enabled === false || Object.values(snapshot.shops ?? {}).some((shop) => shop?.accounting?.enabled === false);
    if (!offAnywhere) return [];
    const books = await db.accountingSettings.findUnique({ where: { companyId }, select: { status: true } });
    if (books?.status !== 'ACTIVE') return [];
    return [{ path: 'modules.accounting.enabled', message: 'The books are active, so the accounting module cannot be switched off' }];
  }

  /** A rollback or import must not set a type that values already stored would no longer fit. */
  private async assertFieldTypesRestorable(tx: Prisma.TransactionClient, companyId: string, fields: CustomFieldDraft[]) {
    const current = await tx.customFieldDefinition.findMany({ where: { companyId } });
    const issues: ConfigIssue[] = [];
    for (const field of fields) {
      const row = current.find((r) => r.moduleKey === field.moduleKey && r.fieldKey === field.fieldKey);
      if (row && row.fieldType !== field.fieldType && (await customFieldHasValues(tx, companyId, row.moduleKey, row.fieldKey))) {
        issues.push({
          path: `customFields.${row.moduleKey}.${row.fieldKey}.fieldType`,
          message: `Records hold ${row.fieldType} values for this field, so it cannot become ${field.fieldType}`,
        });
      }
    }
    if (issues.length) throw new ConfigValidationException(issues);
  }

  /** Resets draft definitions to a rolled-back version. Fields it lacks are archived, never deleted. */
  private async restoreCustomFields(tx: Prisma.TransactionClient, companyId: string, fields: CustomFieldDraft[]) {
    const json = (value: unknown) => (value === undefined || value === null ? Prisma.DbNull : (value as Prisma.InputJsonValue));
    await tx.customFieldDefinition.updateMany({ where: { companyId, archivedAt: null }, data: { archivedAt: new Date() } });
    for (const field of fields) {
      const data = {
        label: field.label,
        fieldType: field.fieldType,
        options: json(field.options),
        validation: json(field.validation),
        required: field.required,
        defaultValue: json(field.defaultValue),
        searchable: field.searchable,
        readRoles: field.readRoles,
        writeRoles: field.writeRoles,
        sortOrder: field.sortOrder,
        archivedAt: null,
      };
      await tx.customFieldDefinition.upsert({
        where: { companyId_moduleKey_fieldKey: { companyId, moduleKey: field.moduleKey, fieldKey: field.fieldKey } },
        create: { companyId, moduleKey: field.moduleKey, fieldKey: field.fieldKey, ...data },
        update: data,
      });
    }
  }

  private async compileOrThrow(db: Db, companyId: string, drafts: DraftRow[], active: ConfigVersion | null, customFields?: CustomFieldDraft[]) {
    const compiled = await this.compile(db, companyId, drafts, active, customFields);
    if (compiled.issues.length) throw new ConfigValidationException(compiled.issues);
    return compiled;
  }

  private async afterCommit(companyId: string, actorId: string, baseVersion: number, result: PublishResult) {
    const { version, changes, warnings } = result;
    await this.audit.log({
      companyId,
      userId: actorId,
      action: AuditAction.UPDATE,
      entityType: 'ConfigVersion',
      entityId: version.id,
      oldValues: { version: baseVersion },
      newValues: {
        version: version.version,
        sourceVersion: version.sourceVersion,
        changeNote: version.changeNote,
        changeCount: changes.length,
        changedPaths: changes.slice(0, AUDITED_PATH_LIMIT).map((c) => c.path),
        appVersion: version.appVersion,
        ...(warnings?.length ? { replacedOnRestore: warnings.slice(0, AUDITED_PATH_LIMIT).map((w) => `${w.path}: ${w.message}`) } : {}),
      },
    });
    this.resolver.invalidateLatest(companyId);
    try {
      await this.redis.del(latestVersionCacheKey(companyId));
    } catch (err) {
      // The latest-version key has a short TTL, so a missed delete only delays visibility.
      this.logger.warn(`Could not invalidate config cache for company ${companyId}: ${(err as Error).message}`);
    }
  }
}

/**
 * The active version as this release reads it, to diff a new version against. A
 * version this release cannot read (published by a newer release before a
 * rollback) is diffed as if nothing were published: the publish itself still works.
 */
function snapshotForDiff(row: ConfigVersion | null): PublishedSnapshot | null {
  if (!row) return null;
  try {
    return readSnapshot(row.snapshot).snapshot;
  } catch (err) {
    if (err instanceof SnapshotIncompatibleError) return null;
    throw err;
  }
}
