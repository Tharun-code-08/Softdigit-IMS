import { Injectable, Logger } from '@nestjs/common';
import { AuditAction, ImportStatus, Prisma } from '@prisma/client';
import { TenantContext } from '../../common/tenant/tenant-context';
import { PrismaService } from '../../prisma/prisma.service';
import { AuditService } from '../audit/audit.service';
import type { ColumnMapping } from './column-mapping';
import { ImportContextService, chunks, type ImportJobOptions } from './import-context.service';
import { type StagedRow, summarize, validateRows } from './import-validation';

const WRITE_BATCH = 2_000;

/**
 * Validates a staged import in the worker: every row is checked against the
 * tenant's data, statuses and issues are stored, and the job ends READY_TO_IMPORT
 * or VALIDATION_FAILED. Only staging tables are written. If the user cancels or
 * remaps meanwhile, the final conditional update finds the job moved on and the
 * result is discarded.
 */
@Injectable()
export class ImportValidationService {
  private readonly logger = new Logger(ImportValidationService.name);

  constructor(
    private readonly prisma: PrismaService,
    private readonly contexts: ImportContextService,
    private readonly audit: AuditService,
  ) {}

  async loadRows(importJobId: string): Promise<(StagedRow & { id: string; status: string })[]> {
    const out: (StagedRow & { id: string; status: string })[] = [];
    let cursor: string | undefined;
    for (;;) {
      const page = await this.prisma.importRow.findMany({
        where: { importJobId },
        orderBy: { id: 'asc' },
        take: 5_000,
        ...(cursor ? { cursor: { id: cursor }, skip: 1 } : {}),
        select: { id: true, rowNumber: true, raw: true, status: true },
      });
      out.push(...page.map((r) => ({ id: r.id, rowNumber: r.rowNumber, cells: r.raw as string[], status: r.status })));
      if (page.length < 5_000) break;
      cursor = page[page.length - 1].id;
    }
    return out.sort((a, b) => a.rowNumber - b.rowNumber);
  }

  private progress(importJobId: string, data: Prisma.ImportJobUpdateManyMutationInput) {
    return TenantContext.detached(() => this.prisma.importJob.updateMany({ where: { id: importJobId, status: ImportStatus.VALIDATING }, data }));
  }

  async run(importJobId: string): Promise<void> {
    const job = await this.prisma.importJob.findUnique({ where: { id: importJobId } });
    if (!job || job.status !== ImportStatus.VALIDATING) return;
    const startedAt = job.updatedAt;
    await this.progress(job.id, { stage: 'Reading rows', progressDone: 0, progressTotal: job.totalRows });
    const rows = await this.loadRows(job.id);
    const options = (job.options ?? {}) as ImportJobOptions;
    const mapping = job.mapping as ColumnMapping;
    const headers = job.headers as string[];

    await this.progress(job.id, { stage: 'Checking rows against your data' });
    const ctx = await this.contexts.build(this.prisma, { companyId: job.companyId, domain: job.domain, mapping, headers, options }, rows);
    const result = validateRows(job.domain, rows, ctx);
    const summary = summarize(result);

    // Write results in batches; progress counts rows written.
    await this.progress(job.id, { stage: 'Saving validation results', progressDone: 0, progressTotal: rows.length });
    await this.prisma.importIssue.deleteMany({ where: { importJobId: job.id } });
    let written = 0;
    for (const batch of chunks(result.rows, WRITE_BATCH)) {
      const payload = JSON.stringify(batch.map((r) => ({ row_number: r.rowNumber, status: r.status, normalized: r.normalized, natural_key: r.naturalKey })));
      await this.prisma.$executeRaw`
        UPDATE import_rows AS r
        SET status = v.status::"ImportRowStatus", normalized = v.normalized, natural_key = v.natural_key
        FROM jsonb_to_recordset(${payload}::jsonb) AS v(row_number int, status text, normalized jsonb, natural_key text)
        WHERE r.import_job_id = ${job.id}::uuid AND r.row_number = v.row_number`;
      written += batch.length;
      const current = await this.progress(job.id, { progressDone: written });
      if (current.count === 0) return; // cancelled or remapped meanwhile
    }
    for (const batch of chunks(result.issues, WRITE_BATCH)) {
      await this.prisma.importIssue.createMany({
        data: batch.map((i) => ({
          importJobId: job.id,
          companyId: job.companyId,
          rowNumber: i.rowNumber,
          column: i.column?.slice(0, 200) ?? null,
          originalValue: i.originalValue?.slice(0, 500) ?? null,
          code: i.code,
          severity: i.severity,
          message: i.message.slice(0, 1_000),
          suggestion: i.suggestion?.slice(0, 500) ?? null,
        })),
      });
    }

    const failed = summary.criticalCount > 0 || summary.invalidRows + summary.duplicateRows > 0 || summary.validRows === 0;
    const next = failed ? ImportStatus.VALIDATION_FAILED : ImportStatus.READY_TO_IMPORT;
    const { count } = await this.prisma.importJob.updateMany({
      // Only the validation this run started: a remap in between restarts it.
      where: { id: job.id, status: ImportStatus.VALIDATING, updatedAt: { gte: startedAt } },
      data: {
        status: next,
        stage: failed ? 'Validation found problems' : 'Ready to import',
        totalRows: summary.totalRows,
        validRows: summary.validRows,
        invalidRows: summary.invalidRows,
        duplicateRows: summary.duplicateRows,
        warningCount: summary.warningCount,
        criticalCount: summary.criticalCount,
        createCount: summary.createCount,
        validatedAt: new Date(),
        progressDone: rows.length,
        progressTotal: rows.length,
        errorCode: summary.validRows === 0 && !summary.criticalCount ? 'NO_VALID_ROWS' : null,
        errorMessage: summary.validRows === 0 && !summary.criticalCount ? 'No row passed validation' : null,
      },
    });
    if (count === 0) {
      this.logger.log(`Validation of import ${job.id} discarded: the import moved on`);
      return;
    }
    await this.audit.log({
      companyId: job.companyId,
      userId: job.createdBy,
      action: AuditAction.IMPORT_VALIDATED,
      entityType: 'ImportJob',
      entityId: job.id,
      oldValues: { status: ImportStatus.VALIDATING },
      newValues: { status: next, ...summary, checksum: job.fileChecksum, mappingProfileVersion: job.mappingProfileVersion },
      metadata: { worker: true },
    });
  }

  /** Marks a validation that crashed as failed, so the user can try again. */
  async markFailed(importJobId: string, error: Error) {
    await this.prisma.importJob.updateMany({
      where: { id: importJobId, status: ImportStatus.VALIDATING },
      data: { status: ImportStatus.FAILED, stage: 'Validation failed', errorCode: 'VALIDATION_CRASHED', errorMessage: error.message.slice(0, 500) },
    });
  }
}
