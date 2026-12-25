import {
  BadRequestException,
  ConflictException,
  ForbiddenException,
  Injectable,
  Logger,
  NotFoundException,
  UnprocessableEntityException,
} from '@nestjs/common';
import { InjectQueue } from '@nestjs/bullmq';
import { AuditAction, ImportDomain, ImportIssueSeverity, ImportJob, ImportRowStatus, ImportStatus, Prisma } from '@prisma/client';
import type { Queue } from 'bullmq';
import { randomUUID } from 'node:crypto';
import { ModuleAccessService } from '../../common/config/module-access.service';
import { StorageService } from '../../common/storage/storage.service';
import { TenantContext } from '../../common/tenant/tenant-context';
import type { RequestUser } from '../../common/types/request-user';
import { accessibleShopIds, isShopScopedRole, requireCompanyId } from '../../common/utils/shop-scope';
import { PrismaService } from '../../prisma/prisma.service';
import { AuditService } from '../audit/audit.service';
import { type ColumnMapping, mappingFromSuggestions, mappingToProfile, suggestMapping, validateMapping } from './column-mapping';
import { detectHeaderRow, detectKind, FileRejectedError, parseSpreadsheet, type ParsedSheet, sanitizeFileName, sha256, extensionOf } from '../../common/spreadsheets/file-inspection';
import type { ImportJobOptions } from './import-context.service';
import { IMPORT_DOMAINS, domainDefinition } from './import-domains';
import { issueReport, type ReportFormat } from './import-files';
import { ImportQuotaService } from './import-quota.service';
import { ImportRollbackService } from './import-rollback.service';
import { CANCELLABLE_STATUSES, COMPLETED_STATUSES, assertTransition } from './import-state';

export const IMPORT_QUEUE = 'data-imports';
export type ImportQueueJob =
  | { type: 'validate' | 'commit' | 'rollback'; importId: string; companyId: string; actorId?: string; reason?: string }
  | { type: 'maintenance' };

const STAGE_BATCH = 1_000;
const PREVIEW_ROWS = 8;

type UploadInput = {
  domain: ImportDomain;
  idempotencyKey: string;
  defaultShopId?: string | null;
  effectiveDate?: string | null;
  file: { originalname: string; mimetype: string; size: number; buffer: Buffer };
};

/** The job as the API returns it: no storage key, counters grouped. */
export function jobView(job: ImportJob & { rollback?: { id: string; reason: string; requestedBy: string; createdAt: Date; summary: Prisma.JsonValue } | null }) {
  const options = (job.options ?? {}) as ImportJobOptions;
  return {
    id: job.id,
    domain: job.domain,
    status: job.status,
    stage: job.stage,
    fileName: job.fileName,
    fileExtension: job.fileExtension,
    fileSize: job.fileSize,
    fileChecksum: job.fileChecksum,
    idempotencyKey: job.idempotencyKey,
    sheets: job.sheets,
    sheetName: job.sheetName,
    headerRow: job.headerRow,
    headers: job.headers,
    mapping: job.mapping,
    mappingProfileId: job.mappingProfileId,
    mappingProfileVersion: job.mappingProfileVersion,
    options: { defaultShopId: options.defaultShopId ?? null, effectiveDate: options.effectiveDate ?? null, skipInvalidRows: options.skipInvalidRows ?? false },
    counts: {
      total: job.totalRows,
      valid: job.validRows,
      invalid: job.invalidRows,
      duplicate: job.duplicateRows,
      warnings: job.warningCount,
      critical: job.criticalCount,
      toCreate: job.createCount,
      toUpdate: 0,
      committed: job.committedRows,
      skipped: job.skippedRows,
    },
    progress: { done: job.progressDone, total: job.progressTotal, percent: job.progressTotal ? Math.min(100, Math.floor((job.progressDone / job.progressTotal) * 100)) : null },
    reconciliation: options.reconciliation ?? null,
    error: job.errorCode ? { code: job.errorCode, message: job.errorMessage } : null,
    createdBy: job.createdBy,
    confirmedBy: job.confirmedBy,
    confirmedAt: job.confirmedAt,
    validatedAt: job.validatedAt,
    startedAt: job.startedAt,
    completedAt: job.completedAt,
    cancelledAt: job.cancelledAt,
    cancelledBy: job.cancelledBy,
    createdAt: job.createdAt,
    updatedAt: job.updatedAt,
    rollback: job.rollback ? { id: job.rollback.id, reason: job.rollback.reason, requestedBy: job.rollback.requestedBy, createdAt: job.rollback.createdAt, summary: job.rollback.summary } : null,
  };
}

/**
 * The import workflow up to the commit: upload and inspect the file, stage a
 * sheet, map columns, queue validation, confirm or cancel, and read results.
 * Nothing here writes business data; the commit and rollback services do, in
 * the worker. Every method checks the import belongs to the caller's company
 * (RLS enforces the same in the database).
 */
@Injectable()
export class DataImportService {
  private readonly logger = new Logger(DataImportService.name);

  constructor(
    private readonly prisma: PrismaService,
    private readonly storage: StorageService,
    private readonly quotas: ImportQuotaService,
    private readonly moduleAccess: ModuleAccessService,
    private readonly audit: AuditService,
    private readonly rollbacks: ImportRollbackService,
    @InjectQueue(IMPORT_QUEUE) private readonly queue: Queue<ImportQueueJob>,
  ) {}

  /** Domain permission (on top of data_import:write) and the domain's modules. */
  async assertDomainAccess(user: RequestUser, domain: ImportDomain) {
    const definition = domainDefinition(domain);
    if (!user.permissions.includes('*') && !user.permissions.includes(definition.permission)) {
      throw new ForbiddenException({ code: 'IMPORT_PERMISSION_DENIED', message: `Importing ${definition.label.toLowerCase()} needs the ${definition.permission} permission`, details: { permission: definition.permission } });
    }
    const companyId = requireCompanyId(user);
    for (const key of definition.modules) await this.moduleAccess.assertEnabled(companyId, user.shopId ?? null, key);
  }

  /** Shops the user may import into: one for shop-scoped roles, the company's otherwise. */
  private allowedShopIds(user: RequestUser): string[] {
    if (isShopScopedRole(user.role)) return accessibleShopIds(user);
    return user.tenantShopIds ?? [];
  }

  private assertShop(user: RequestUser, shopId: string | null | undefined) {
    if (!shopId) return;
    if (!this.allowedShopIds(user).includes(shopId)) throw new ForbiddenException({ code: 'SHOP_SCOPE_MISMATCH', message: 'You cannot import into that store' });
  }

  private assertDate(date: string | null | undefined) {
    if (!date) return;
    if (!/^\d{4}-\d{2}-\d{2}$/.test(date) || Number.isNaN(Date.parse(`${date}T00:00:00Z`))) {
      throw new BadRequestException({ code: 'INVALID_DATE', message: 'effectiveDate must be a date (yyyy-mm-dd)' });
    }
  }

  async findOwned(user: RequestUser, id: string) {
    const companyId = requireCompanyId(user);
    const job = await this.prisma.importJob.findFirst({ where: { id, companyId }, include: { rollback: true } });
    if (!job) throw new NotFoundException({ code: 'IMPORT_NOT_FOUND', message: 'Import not found' });
    return job;
  }

  async upload(user: RequestUser, input: UploadInput) {
    const companyId = requireCompanyId(user);
    if (!(input.domain in IMPORT_DOMAINS)) throw new BadRequestException({ code: 'UNKNOWN_IMPORT_DOMAIN', message: 'Unknown import type' });
    if (!/^[A-Za-z0-9_-]{8,128}$/.test(input.idempotencyKey ?? '')) {
      throw new BadRequestException({ code: 'IDEMPOTENCY_KEY_REQUIRED', message: 'Send an Idempotency-Key of 8-128 letters, digits, - or _' });
    }
    await this.assertDomainAccess(user, input.domain);
    this.assertShop(user, input.defaultShopId);
    this.assertDate(input.effectiveDate);

    const checksum = sha256(input.file.buffer);
    // A retry of the same upload returns the import it created.
    const replay = await this.prisma.importJob.findUnique({ where: { companyId_idempotencyKey: { companyId, idempotencyKey: input.idempotencyKey } }, include: { rollback: true } });
    if (replay) return this.replayOrConflict(replay, input.domain, checksum);

    const { limits } = await this.quotas.limits(companyId);
    this.quotas.assertDomain(limits, input.domain);
    this.quotas.assertFileSize(limits, input.file.size);

    const fileName = sanitizeFileName(input.file.originalname);
    let sheets: ParsedSheet[];
    let kind;
    try {
      kind = detectKind(fileName, input.file.mimetype, input.file.buffer);
      // One spare row for the header and a margin to detect an over-limit file.
      sheets = parseSpreadsheet(kind, input.file.buffer, limits.maxRowsPerImport + 25);
    } catch (err) {
      if (err instanceof FileRejectedError) {
        await this.audit.log({ companyId, userId: user.id, action: AuditAction.IMPORT_FAILED, entityType: 'ImportJob', newValues: { stage: 'upload', domain: input.domain, fileName, checksum, code: err.code } });
        throw new UnprocessableEntityException({ code: err.code, message: err.message });
      }
      throw err;
    }

    const id = randomUUID();
    // Inside the tenant's storage namespace, so it is metered against the tenant's storage quota.
    const storageKey = `tenant-${companyId}/imports/${id}/source.${kind}`;
    await this.storage.writeBuffer(storageKey, input.file.buffer, { contentType: 'application/octet-stream', companyId });
    const options: ImportJobOptions = {
      defaultShopId: input.defaultShopId ?? null,
      effectiveDate: input.effectiveDate ?? null,
      allowedShopIds: this.allowedShopIds(user),
    };
    let job: ImportJob;
    try {
      job = await this.prisma.$transaction(async (tx) => {
        await this.quotas.lock(tx, companyId);
        await this.quotas.assertConcurrency(tx, companyId, limits);
        return tx.importJob.create({
          data: {
            id,
            companyId,
            domain: input.domain,
            status: ImportStatus.UPLOADED,
            stage: 'File inspected',
            idempotencyKey: input.idempotencyKey,
            fileName,
            fileExtension: extensionOf(fileName),
            mimeType: input.file.mimetype.slice(0, 120),
            fileSize: input.file.size,
            fileChecksum: checksum,
            storageKey,
            sheets: sheets.map((s) => ({ name: s.name, rowCount: s.rows.length, preview: s.rows.slice(0, PREVIEW_ROWS) })) as Prisma.InputJsonValue,
            options: options as Prisma.InputJsonValue,
            createdBy: user.id,
          },
        });
      });
    } catch (err) {
      await this.storage.deleteObject(storageKey).catch(() => undefined);
      if (err instanceof Prisma.PrismaClientKnownRequestError && err.code === 'P2002') {
        // A concurrent retry with the same key won the insert.
        const winner = await this.prisma.importJob.findUnique({ where: { companyId_idempotencyKey: { companyId, idempotencyKey: input.idempotencyKey } }, include: { rollback: true } });
        if (winner) return this.replayOrConflict(winner, input.domain, checksum);
      }
      throw err;
    }
    await this.audit.log({
      companyId,
      userId: user.id,
      action: AuditAction.IMPORT_UPLOADED,
      entityType: 'ImportJob',
      entityId: job.id,
      newValues: { domain: job.domain, fileName, fileSize: job.fileSize, checksum, sheets: sheets.map((s) => s.name), status: job.status },
    });

    // A single sheet needs no choice: stage it straight away with the detected header row.
    if (sheets.length === 1) {
      try {
        return await this.stage(user, job, sheets[0], detectHeaderRow(sheets[0].rows));
      } catch (err) {
        if (err instanceof UnprocessableEntityException) return { ...jobView(await this.findOwned(user, job.id)), stagingError: err.getResponse() };
        throw err;
      }
    }
    return jobView({ ...job, rollback: null });
  }

  private replayOrConflict(job: ImportJob & { rollback: unknown }, domain: ImportDomain, checksum: string) {
    if (job.domain !== domain || job.fileChecksum !== checksum) {
      throw new ConflictException({ code: 'IDEMPOTENCY_KEY_REUSED', message: 'This idempotency key was already used for a different file', details: { importId: job.id } });
    }
    return { ...jobView(job as never), replayed: true };
  }

  /** Chooses the sheet and header row of a workbook and stages its rows. */
  async selectSheet(user: RequestUser, id: string, body: { sheetName: string; headerRow?: number }) {
    const job = await this.findOwned(user, id);
    await this.assertDomainAccess(user, job.domain);
    if (!([ImportStatus.UPLOADED, ImportStatus.MAPPING_REQUIRED, ImportStatus.VALIDATION_FAILED, ImportStatus.READY_TO_IMPORT] as ImportStatus[]).includes(job.status)) {
      assertTransition(job.status, ImportStatus.MAPPING_REQUIRED);
    }
    if (!job.storageKey || job.fileDeletedAt) throw new ConflictException({ code: 'IMPORT_FILE_EXPIRED', message: 'The uploaded file is no longer available; upload it again' });
    const { limits } = await this.quotas.limits(job.companyId);
    const buffer = await this.storage.readBuffer(job.storageKey);
    const kind = detectKind(job.fileName, job.mimeType, buffer);
    const sheet = parseSpreadsheet(kind, buffer, limits.maxRowsPerImport + 25).find((s) => s.name === body.sheetName);
    if (!sheet) throw new BadRequestException({ code: 'UNKNOWN_SHEET', message: `Sheet "${body.sheetName}" is not in this workbook` });
    const headerRow = body.headerRow ?? detectHeaderRow(sheet.rows);
    return this.stage(user, job, sheet, headerRow);
  }

  /**
   * Stages a sheet: headers from `headerRow`, every non-blank row below it as an
   * import row, and a suggested mapping (from the latest saved profile when its
   * headers match). Leaves the job in MAPPING_REQUIRED.
   */
  private async stage(user: RequestUser, job: ImportJob, sheet: ParsedSheet, headerRow: number) {
    if (!Number.isInteger(headerRow) || headerRow < 1 || headerRow > Math.min(sheet.rows.length, 50)) {
      throw new UnprocessableEntityException({ code: 'INVALID_HEADER_ROW', message: 'Choose a header row within the first 50 rows of the sheet' });
    }
    const { limits } = await this.quotas.limits(job.companyId);
    const headerCells = sheet.rows[headerRow - 1] ?? [];
    const width = Math.max(headerCells.length, ...sheet.rows.slice(headerRow, headerRow + 200).map((r) => r.length));
    const seen = new Map<string, number>();
    const headers = Array.from({ length: width }, (_, i) => {
      const base = (headerCells[i] ?? '').replace(/\s+/g, ' ').trim().slice(0, 100) || `Column ${i + 1}`;
      const count = (seen.get(base.toLowerCase()) ?? 0) + 1;
      seen.set(base.toLowerCase(), count);
      return count > 1 ? `${base} (${count})` : base;
    });
    const dataRows = sheet.rows
      .map((cells, index) => ({ rowNumber: index + 1, cells }))
      .slice(headerRow)
      .filter((r) => r.cells.some((c) => c.trim() !== ''));
    if (dataRows.length === 0) throw new UnprocessableEntityException({ code: 'NO_DATA_ROWS', message: `Sheet "${sheet.name}" has no data rows below row ${headerRow}` });
    if (dataRows.length > limits.maxRowsPerImport) {
      throw new UnprocessableEntityException({ code: 'IMPORT_TOO_MANY_ROWS', message: `The sheet has more than ${limits.maxRowsPerImport} rows, the most your plan allows in one import. Split the file.`, details: { maxRowsPerImport: limits.maxRowsPerImport } });
    }

    const profile = await this.prisma.importMappingProfile.findFirst({ where: { companyId: job.companyId, domain: job.domain }, orderBy: { updatedAt: 'desc' } });
    const suggestions = suggestMapping(job.domain, headers, (profile?.mapping ?? undefined) as Record<string, string | null> | undefined);
    const usedProfile = profile && suggestions.some((s) => s.confidence === 'exact' && (profile.mapping as Record<string, string | null>)[s.field] === s.header);

    await this.prisma.$transaction(async (tx) => {
      const { count } = await tx.importJob.updateMany({
        where: { id: job.id, companyId: job.companyId, status: { in: [ImportStatus.UPLOADED, ImportStatus.MAPPING_REQUIRED, ImportStatus.VALIDATION_FAILED, ImportStatus.READY_TO_IMPORT] } },
        data: {
          status: ImportStatus.MAPPING_REQUIRED,
          stage: 'Waiting for column mapping',
          sheetName: sheet.name,
          headerRow,
          headers: headers as Prisma.InputJsonValue,
          mapping: mappingFromSuggestions(suggestions) as Prisma.InputJsonValue,
          mappingProfileId: usedProfile ? profile!.id : null,
          mappingProfileVersion: usedProfile ? profile!.version : null,
          totalRows: dataRows.length,
          validRows: 0,
          invalidRows: 0,
          duplicateRows: 0,
          warningCount: 0,
          criticalCount: 0,
          createCount: 0,
          progressDone: 0,
          progressTotal: 0,
          validatedAt: null,
          errorCode: null,
          errorMessage: null,
        },
      });
      if (count === 0) throw new ConflictException({ code: 'IMPORT_INVALID_STATE', message: 'The import changed while its sheet was being staged; reload it' });
      await tx.importIssue.deleteMany({ where: { importJobId: job.id } });
      await tx.importRow.deleteMany({ where: { importJobId: job.id } });
      for (let i = 0; i < dataRows.length; i += STAGE_BATCH) {
        await tx.importRow.createMany({
          data: dataRows.slice(i, i + STAGE_BATCH).map((r) => ({
            importJobId: job.id,
            companyId: job.companyId,
            rowNumber: r.rowNumber,
            raw: r.cells.slice(0, width) as Prisma.InputJsonValue,
          })),
        });
      }
    }, { timeout: 120_000 });
    const staged = await this.findOwned(user, job.id);
    return { ...jobView(staged), suggestions };
  }

  /** Saves the mapping (optionally as a reusable profile) and queues validation. */
  async saveMapping(user: RequestUser, id: string, body: { mapping: ColumnMapping; profileName?: string; defaultShopId?: string | null; effectiveDate?: string | null }) {
    const job = await this.findOwned(user, id);
    await this.assertDomainAccess(user, job.domain);
    assertTransition(job.status, ImportStatus.VALIDATING);
    if (!job.headers) throw new ConflictException({ code: 'IMPORT_NOT_STAGED', message: 'Choose a sheet before mapping columns' });
    this.assertShop(user, body.defaultShopId);
    this.assertDate(body.effectiveDate);
    const headers = job.headers as string[];
    const mapping: ColumnMapping = {};
    for (const field of IMPORT_DOMAINS[job.domain].fields) {
      const value = body.mapping?.[field.key];
      mapping[field.key] = value === undefined || value === null ? null : value;
    }
    for (const key of Object.keys(body.mapping ?? {})) if (!(key in mapping)) mapping[key] = body.mapping[key];
    const sample = await this.prisma.importRow.findMany({ where: { importJobId: job.id }, orderBy: { rowNumber: 'asc' }, take: 50, select: { raw: true } });
    const problems = validateMapping(job.domain, mapping, headers, sample.map((r) => r.raw as string[]));
    if (problems.length) throw new UnprocessableEntityException({ code: 'INVALID_MAPPING', message: problems[0].message, details: { problems } });

    let profile: { id: string; version: number } | null = null;
    if (body.profileName?.trim()) {
      const name = body.profileName.trim().slice(0, 80);
      const saved = mappingToProfile(mapping, headers) as Prisma.InputJsonValue;
      profile = await this.prisma.importMappingProfile.upsert({
        where: { companyId_domain_name: { companyId: job.companyId, domain: job.domain, name } },
        create: { companyId: job.companyId, domain: job.domain, name, mapping: saved, createdBy: user.id },
        update: { mapping: saved, version: { increment: 1 }, updatedBy: user.id },
        select: { id: true, version: true },
      });
    }
    const previous = (job.options ?? {}) as ImportJobOptions;
    const options: ImportJobOptions = {
      ...previous,
      defaultShopId: body.defaultShopId === undefined ? previous.defaultShopId ?? null : body.defaultShopId,
      effectiveDate: body.effectiveDate === undefined ? previous.effectiveDate ?? null : body.effectiveDate,
      allowedShopIds: this.allowedShopIds(user),
    };
    const { count } = await this.prisma.importJob.updateMany({
      where: { id: job.id, companyId: job.companyId, status: job.status },
      data: {
        status: ImportStatus.VALIDATING,
        stage: 'Queued for validation',
        mapping: mapping as Prisma.InputJsonValue,
        options: options as Prisma.InputJsonValue,
        ...(profile ? { mappingProfileId: profile.id, mappingProfileVersion: profile.version } : {}),
        progressDone: 0,
        progressTotal: job.totalRows,
        errorCode: null,
        errorMessage: null,
      },
    });
    if (count === 0) throw new ConflictException({ code: 'IMPORT_INVALID_STATE', message: 'The import changed; reload it and try again' });
    await this.audit.log({
      companyId: job.companyId,
      userId: user.id,
      action: AuditAction.IMPORT_MAPPED,
      entityType: 'ImportJob',
      entityId: job.id,
      oldValues: { status: job.status, mapping: job.mapping as Prisma.InputJsonValue },
      newValues: { status: ImportStatus.VALIDATING, mapping: mapping as Prisma.InputJsonValue, mappingProfileId: profile?.id ?? job.mappingProfileId, checksum: job.fileChecksum },
    });
    await this.enqueue({ type: 'validate', importId: job.id, companyId: job.companyId }, `validate:${job.id}:${Date.now()}`);
    return jobView(await this.findOwned(user, job.id));
  }

  /**
   * Confirms the import: counts it against the monthly quota and moves it to
   * IMPORTING in one transaction, then queues the commit. Confirming twice (a
   * retry after a timeout, or two clicks) returns the import without counting
   * or queueing it again.
   */
  async confirm(user: RequestUser, id: string, body: { skipInvalidRows?: boolean }) {
    const job = await this.findOwned(user, id);
    await this.assertDomainAccess(user, job.domain);
    if (job.confirmedBy && ([ImportStatus.IMPORTING, ...COMPLETED_STATUSES] as ImportStatus[]).includes(job.status)) {
      return { ...jobView(job), replayed: true };
    }
    const definition = domainDefinition(job.domain);
    const skip = Boolean(body.skipInvalidRows);
    const hasInvalid = job.invalidRows + job.duplicateRows > 0;
    if (job.status === ImportStatus.VALIDATION_FAILED || (job.status === ImportStatus.FAILED && hasInvalid)) {
      if (definition.strict) throw new ConflictException({ code: 'IMPORT_HAS_ERRORS', message: `${definition.label} imports are all-or-nothing: fix every error and upload the file again` });
      if (!skip) throw new ConflictException({ code: 'IMPORT_HAS_ERRORS', message: 'Some rows have errors. Fix them, or confirm again choosing to skip the invalid rows.' });
      if (job.criticalCount > 0) throw new ConflictException({ code: 'IMPORT_HAS_CRITICAL_ERRORS', message: 'The file has critical errors that block the whole import' });
      if (job.validRows === 0) throw new ConflictException({ code: 'IMPORT_NO_VALID_ROWS', message: 'No row is valid; there is nothing to import' });
    } else if (job.status === ImportStatus.FAILED) {
      if (!job.validatedAt) throw new ConflictException({ code: 'IMPORT_NOT_VALIDATED', message: 'Validate the import again before confirming it' });
    } else {
      assertTransition(job.status, ImportStatus.IMPORTING);
    }
    if (job.status !== ImportStatus.FAILED && !job.validatedAt) throw new ConflictException({ code: 'IMPORT_NOT_VALIDATED', message: 'The import has not been validated' });

    const { limits } = await this.quotas.limits(job.companyId);
    const previous = (job.options ?? {}) as ImportJobOptions;
    await this.prisma.$transaction(async (tx) => {
      await this.quotas.lock(tx, job.companyId);
      // A retry after a failed commit was already counted when first confirmed.
      if (!previous.quotaCounted) await this.quotas.consumeImport(tx, job.companyId, limits, job.fileSize);
      const { count } = await tx.importJob.updateMany({
        where: { id: job.id, companyId: job.companyId, status: job.status },
        data: {
          status: ImportStatus.IMPORTING,
          stage: 'Queued for import',
          confirmedBy: user.id,
          confirmedAt: new Date(),
          options: { ...previous, skipInvalidRows: skip, quotaCounted: true } as Prisma.InputJsonValue,
          progressDone: 0,
          progressTotal: skip ? job.validRows : job.totalRows,
          errorCode: null,
          errorMessage: null,
        },
      });
      // Lost the race to another confirm: roll back the quota increment with this transaction.
      if (count === 0) throw new ConflictException({ code: 'IMPORT_ALREADY_CONFIRMED', message: 'This import was confirmed by another request' });
    });
    await this.audit.logRequired({
      companyId: job.companyId,
      userId: user.id,
      action: AuditAction.IMPORT_CONFIRMED,
      entityType: 'ImportJob',
      entityId: job.id,
      oldValues: { status: job.status },
      newValues: { status: ImportStatus.IMPORTING, domain: job.domain, checksum: job.fileChecksum, mapping: job.mapping as Prisma.InputJsonValue, mappingProfileVersion: job.mappingProfileVersion, skipInvalidRows: skip, validRows: job.validRows },
    });
    await this.enqueue({ type: 'commit', importId: job.id, companyId: job.companyId }, `commit:${job.id}`);
    return jobView(await this.findOwned(user, job.id));
  }

  async cancel(user: RequestUser, id: string) {
    const job = await this.findOwned(user, id);
    if (!(CANCELLABLE_STATUSES as ImportStatus[]).includes(job.status)) {
      throw new ConflictException({ code: 'IMPORT_NOT_CANCELLABLE', message: job.status === ImportStatus.IMPORTING ? 'The import is already being written and cannot be cancelled' : `A ${job.status.toLowerCase().replace(/_/g, ' ')} import cannot be cancelled` });
    }
    const { count } = await this.prisma.importJob.updateMany({
      where: { id: job.id, companyId: job.companyId, status: { in: [...CANCELLABLE_STATUSES] } },
      data: { status: ImportStatus.CANCELLED, stage: 'Cancelled', cancelledBy: user.id, cancelledAt: new Date() },
    });
    if (count === 0) throw new ConflictException({ code: 'IMPORT_NOT_CANCELLABLE', message: 'The import moved on before it could be cancelled; reload it' });
    await this.deleteSourceFile(job);
    await this.audit.log({ companyId: job.companyId, userId: user.id, action: AuditAction.IMPORT_CANCELLED, entityType: 'ImportJob', entityId: job.id, oldValues: { status: job.status }, newValues: { status: ImportStatus.CANCELLED } });
    return jobView(await this.findOwned(user, job.id));
  }

  async deleteSourceFile(job: Pick<ImportJob, 'id' | 'companyId' | 'storageKey' | 'fileDeletedAt'>) {
    if (!job.storageKey || job.fileDeletedAt) return;
    const storageKey = job.storageKey;
    try {
      // As the owning company: storage accounting needs the tenant, and the
      // maintenance sweep calls this with system access.
      await TenantContext.run({ companyId: job.companyId, inRLSTx: false, systemAccess: false }, async () => {
        await this.storage.deleteObject(storageKey);
        await this.prisma.importJob.updateMany({ where: { id: job.id, companyId: job.companyId }, data: { fileDeletedAt: new Date() } });
      });
    } catch (err) {
      this.logger.warn(`Could not delete import file for ${job.id}: ${(err as Error).message}`);
    }
  }

  async rollbackEligibility(user: RequestUser, id: string) {
    const job = await this.findOwned(user, id);
    return this.rollbacks.eligibility(job);
  }

  /** Checks the import can be reversed now, marks it ROLLBACK_PENDING and queues the reversal. */
  async requestRollback(user: RequestUser, id: string, body: { reason: string }) {
    const job = await this.findOwned(user, id);
    await this.assertDomainAccess(user, job.domain);
    const reason = body.reason?.trim();
    if (!reason || reason.length < 5) throw new BadRequestException({ code: 'ROLLBACK_REASON_REQUIRED', message: 'Give a reason for the rollback (at least 5 characters)' });
    if (job.rollback || job.status === ImportStatus.ROLLED_BACK) throw new ConflictException({ code: 'IMPORT_ALREADY_ROLLED_BACK', message: 'This import has already been rolled back' });
    if (job.status === ImportStatus.ROLLBACK_PENDING) throw new ConflictException({ code: 'ROLLBACK_IN_PROGRESS', message: 'A rollback of this import is already in progress' });
    const eligibility = await this.rollbacks.eligibility(job);
    if (!eligibility.eligible) {
      throw new ConflictException({ code: 'ROLLBACK_NOT_ELIGIBLE', message: eligibility.reasons[0] ?? 'This import cannot be rolled back', details: eligibility });
    }
    const options = (job.options ?? {}) as ImportJobOptions;
    const { count } = await this.prisma.importJob.updateMany({
      where: { id: job.id, companyId: job.companyId, status: { in: [...COMPLETED_STATUSES] } },
      data: { status: ImportStatus.ROLLBACK_PENDING, stage: 'Queued for rollback', options: { ...options, statusBeforeRollback: job.status } as Prisma.InputJsonValue, errorCode: null, errorMessage: null },
    });
    if (count === 0) throw new ConflictException({ code: 'ROLLBACK_IN_PROGRESS', message: 'The import changed before the rollback started; reload it' });
    await this.enqueue({ type: 'rollback', importId: job.id, companyId: job.companyId, actorId: user.id, reason }, `rollback:${job.id}`);
    return jobView(await this.findOwned(user, job.id));
  }

  /**
   * Queues work for the worker. Each call gets its own BullMQ job id (BullMQ would
   * silently drop a re-add of a kept id, e.g. a commit retried after a failure);
   * duplicate runs are harmless because every operation re-checks the import's
   * status under a lock. BullMQ refuses ids with a single ':', hence '-'.
   */
  async enqueue(data: ImportQueueJob, label: string) {
    const jobId = `${label.replace(/:/g, '-')}-${Date.now().toString(36)}${Math.random().toString(36).slice(2, 6)}`;
    try {
      await this.queue.add(data.type, data, { jobId, attempts: 3, backoff: { type: 'exponential', delay: 5_000 }, removeOnComplete: { age: 3_600 }, removeOnFail: { age: 7 * 86_400 } });
    } catch (err) {
      // The import is already in its queued state; the maintenance sweep re-queues it.
      this.logger.error(`Could not queue ${data.type} for import: ${(err as Error).message}`);
    }
  }

  async list(user: RequestUser, query: { domain?: ImportDomain; status?: ImportStatus; cursor?: string; take?: number }) {
    const companyId = requireCompanyId(user);
    const take = Math.min(Math.max(query.take ?? 20, 1), 100);
    const rows = await this.prisma.importJob.findMany({
      where: { companyId, ...(query.domain ? { domain: query.domain } : {}), ...(query.status ? { status: query.status } : {}) },
      orderBy: [{ createdAt: 'desc' }, { id: 'desc' }],
      take: take + 1,
      ...(query.cursor ? { cursor: { id: query.cursor }, skip: 1 } : {}),
      include: { rollback: true },
    });
    const hasMore = rows.length > take;
    const items = rows.slice(0, take);
    const users = await this.userNames(items.flatMap((j) => [j.createdBy, j.confirmedBy].filter((v): v is string => !!v)));
    return {
      items: items.map((j) => ({ ...jobView(j), createdByName: users.get(j.createdBy) ?? null, rollbackEligible: (COMPLETED_STATUSES as ImportStatus[]).includes(j.status) && !j.rollback })),
      meta: { nextCursor: hasMore ? items[items.length - 1].id : null, hasMore, limit: take },
    };
  }

  async detail(user: RequestUser, id: string) {
    const job = await this.findOwned(user, id);
    const users = await this.userNames([job.createdBy, job.confirmedBy, job.cancelledBy, job.rollback?.requestedBy].filter((v): v is string => !!v));
    const [issueCounts, links] = await Promise.all([
      this.prisma.importIssue.groupBy({ by: ['severity'], where: { importJobId: job.id }, _count: { _all: true } }),
      this.prisma.importRecordLink.groupBy({ by: ['entityType', 'operation'], where: { importJobId: job.id }, _count: { _all: true } }),
    ]);
    const headers = (job.headers ?? null) as string[] | null;
    return {
      ...jobView(job),
      // What the mapper would suggest for these headers, so the mapping screen can show its confidence.
      suggestions: headers ? suggestMapping(job.domain, headers) : [],
      domainDefinition: IMPORT_DOMAINS[job.domain],
      issueCounts: Object.fromEntries(issueCounts.map((c) => [c.severity, c._count._all])),
      records: links.map((l) => ({ entityType: l.entityType, operation: l.operation, count: l._count._all })),
      users: Object.fromEntries(users),
    };
  }

  async rows(user: RequestUser, id: string, query: { status?: ImportRowStatus; cursor?: string; take?: number }) {
    const job = await this.findOwned(user, id);
    const take = Math.min(Math.max(query.take ?? 50, 1), 200);
    const rows = await this.prisma.importRow.findMany({
      where: { importJobId: job.id, ...(query.status ? { status: query.status } : {}) },
      orderBy: { rowNumber: 'asc' },
      take: take + 1,
      ...(query.cursor ? { cursor: { id: query.cursor }, skip: 1 } : {}),
      select: { id: true, rowNumber: true, raw: true, normalized: true, status: true, naturalKey: true },
    });
    const hasMore = rows.length > take;
    const items = rows.slice(0, take);
    const issues = items.length
      ? await this.prisma.importIssue.findMany({ where: { importJobId: job.id, rowNumber: { in: items.map((r) => r.rowNumber) } }, orderBy: [{ rowNumber: 'asc' }, { severity: 'asc' }] })
      : [];
    return {
      items: items.map((r) => ({ ...r, issues: issues.filter((i) => i.rowNumber === r.rowNumber).map(issueView) })),
      meta: { nextCursor: hasMore ? items[items.length - 1].id : null, hasMore, limit: take },
    };
  }

  async issues(user: RequestUser, id: string, query: { severity?: ImportIssueSeverity; rowNumber?: number; cursor?: string; take?: number }) {
    const job = await this.findOwned(user, id);
    const take = Math.min(Math.max(query.take ?? 50, 1), 200);
    const rows = await this.prisma.importIssue.findMany({
      where: { importJobId: job.id, ...(query.severity ? { severity: query.severity } : {}), ...(query.rowNumber ? { rowNumber: query.rowNumber } : {}) },
      orderBy: [{ rowNumber: { sort: 'asc', nulls: 'first' } }, { id: 'asc' }],
      take: take + 1,
      ...(query.cursor ? { cursor: { id: query.cursor }, skip: 1 } : {}),
    });
    const hasMore = rows.length > take;
    const items = rows.slice(0, take);
    return { items: items.map(issueView), meta: { nextCursor: hasMore ? items[items.length - 1].id : null, hasMore, limit: take } };
  }

  async errorReport(user: RequestUser, id: string, format: ReportFormat) {
    const job = await this.findOwned(user, id);
    const issues = await this.prisma.importIssue.findMany({ where: { importJobId: job.id }, orderBy: [{ rowNumber: { sort: 'asc', nulls: 'first' } }, { id: 'asc' }] });
    const base = job.fileName.replace(/\.[^.]+$/, '').replace(/[^A-Za-z0-9_-]/g, '_').slice(0, 60) || 'import';
    return { buffer: issueReport(issues, format), fileName: `${base}-errors.${format}`, contentType: format === 'xlsx' ? 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet' : 'text/csv; charset=utf-8' };
  }

  listProfiles(user: RequestUser, domain?: ImportDomain) {
    return this.prisma.importMappingProfile.findMany({ where: { companyId: requireCompanyId(user), ...(domain ? { domain } : {}) }, orderBy: [{ domain: 'asc' }, { name: 'asc' }] });
  }

  async deleteProfile(user: RequestUser, id: string) {
    const { count } = await this.prisma.importMappingProfile.deleteMany({ where: { id, companyId: requireCompanyId(user) } });
    if (!count) throw new NotFoundException({ code: 'PROFILE_NOT_FOUND', message: 'Mapping profile not found' });
    return { deleted: true };
  }

  private async userNames(ids: string[]) {
    const unique = [...new Set(ids)];
    if (!unique.length) return new Map<string, string>();
    const users = await this.prisma.user.findMany({ where: { id: { in: unique } }, select: { id: true, name: true } });
    return new Map(users.map((u) => [u.id, u.name]));
  }
}

function issueView(i: { id: string; rowNumber: number | null; column: string | null; originalValue: string | null; code: string; severity: ImportIssueSeverity; message: string; suggestion: string | null }) {
  return { id: i.id, rowNumber: i.rowNumber, column: i.column, originalValue: i.originalValue, code: i.code, severity: i.severity, message: i.message, suggestion: i.suggestion };
}
