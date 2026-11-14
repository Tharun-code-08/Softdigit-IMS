import { OnWorkerEvent, Processor, WorkerHost } from '@nestjs/bullmq';
import { Logger } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { Job } from 'bullmq';
import * as fs from 'fs/promises';
import * as path from 'path';
import { DocumentPdfService } from '../../common/pdf/document-pdf.service';
import { PrismaService } from '../../prisma/prisma.service';
import { JobFailureService } from '../../common/queues/job-failure.service';
import { MetricsService } from '../../common/observability/metrics.service';
import { runJobAsCompany } from '../../common/tenant/job-tenant';
import { TenantStorageService } from '../../common/observability/tenant-storage.service';
import { TenantContext } from '../../common/tenant/tenant-context';
import { randomUUID } from 'node:crypto';

type ExportJob = { type: 'po-pdf'; purchaseOrderId: string };

@Processor('exports')
export class ExportProcessor extends WorkerHost {
  private readonly logger = new Logger(ExportProcessor.name);

  constructor(
    private readonly prisma: PrismaService,
    private readonly config: ConfigService,
    private readonly failures: JobFailureService,
    private readonly metrics: MetricsService,
    private readonly documentPdf: DocumentPdfService,
    private readonly accounting: TenantStorageService,
  ) {
    super();
  }

  @OnWorkerEvent('completed')
  onCompleted(job: Job<ExportJob>) {
    const durationSec = (Date.now() - (job.processedOn ?? Date.now())) / 1000;
    this.metrics.bullJobDuration
      .labels('exports', String(job.name), 'completed')
      .observe(Math.max(0, durationSec));
  }

  @OnWorkerEvent('failed')
  async onFailed(job: Job<ExportJob>, err: Error) {
    const durationSec = (Date.now() - (job.processedOn ?? Date.now())) / 1000;
    this.metrics.bullJobDuration
      .labels('exports', String(job.name), 'failed')
      .observe(Math.max(0, durationSec));
    await this.failures.record(job, err);
  }

  /** Runs as the company that owns the purchase order (#239). */
  process(job: Job<ExportJob>) {
    return runJobAsCompany(
      `export ${job.data?.type}`,
      async () =>
        (
          await this.prisma.purchaseOrderHeader.findUnique({
            where: { id: job.data.purchaseOrderId },
            select: { shop: { select: { companyId: true } } },
          })
        )?.shop.companyId,
      () => this.handle(job),
      this.logger,
    );
  }

  private async handle(job: Job<ExportJob>): Promise<{ downloadUrl: string; fileName: string }> {
    const dir = this.config.get<string>('EXPORT_STORAGE_DIR', './storage/exports');
    await fs.mkdir(dir, { recursive: true });

    if (job.data.type === 'po-pdf') {
      const pdfResult = await this.documentPdf.renderPurchaseOrderPdfById(job.data.purchaseOrderId);
      const companyId = TenantContext.get()?.companyId;
      if (!companyId) throw new Error('Tenant scope required for export storage');
      const fileName = `${randomUUID()}.pdf`;
      const key = `tenant-${companyId}/purchase-orders/${job.data.purchaseOrderId}/${fileName}`;
      const outPath = path.join(dir, key);
      await fs.mkdir(path.dirname(outPath), { recursive: true });
      const cleanup = async () => { try { await fs.unlink(outPath); } catch (error) { if ((error as NodeJS.ErrnoException).code !== 'ENOENT') throw error; } };
      await this.accounting.store(companyId, TenantStorageService.localKind('exports', dir), key, pdfResult.buffer, () => fs.writeFile(outPath, pdfResult.buffer), cleanup);
      return { downloadUrl: `/api/v1/export/files/${job.data.purchaseOrderId}/${fileName}`, fileName: pdfResult.filename };
    }

    this.logger.warn(`Unknown job type: ${JSON.stringify(job.data)}`);
    throw new Error('Unknown export job');
  }
}
