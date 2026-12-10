import { OnWorkerEvent, Processor, WorkerHost } from '@nestjs/bullmq';
import { Logger } from '@nestjs/common';
import { Job } from 'bullmq';
import { DOCUMENT_EMAIL_QUEUE } from './document-email.constants';
import { DocumentEmailService } from './document-email.service';
import { BusinessMailService } from '../business-mail/business-mail.service';
import { TenantContext } from '../../common/tenant/tenant-context';
import { runJobAsCompany } from '../../common/tenant/job-tenant';
import { PrismaService } from '../../prisma/prisma.service';

type OutboxJobData = { outboxId: string };

@Processor(DOCUMENT_EMAIL_QUEUE)
export class DocumentEmailProcessor extends WorkerHost {
  private readonly logger = new Logger(DocumentEmailProcessor.name);

  constructor(
    private readonly documentEmail: DocumentEmailService,
    private readonly prisma: PrismaService,
    private readonly businessMail: BusinessMailService,
  ) {
    super();
  }

  /** Runs as the company whose document is being emailed (#239). The sweep looks across all of them. */
  process(job: Job<OutboxJobData>) {
    if (job.name === 'sweep') return TenantContext.runWithSystemAccess(() => this.businessMail.sweep());
    return runJobAsCompany(
      'document email',
      async () =>
        (await this.prisma.documentEmailOutbox.findUnique({ where: { id: job.data.outboxId }, select: { companyId: true } }))
          ?.companyId,
      () => this.handle(job),
      this.logger,
    );
  }

  private async handle(job: Job<OutboxJobData>) {
    const { outboxId } = job.data;
    try {
      await this.documentEmail.processOutbox(outboxId);
      return { ok: true, outboxId };
    } catch (err) {
      const message = (err as Error).message ?? 'Retry failed';
      await this.documentEmail.scheduleBackgroundRetry(outboxId, message);
      this.logger.warn(`Document email retry failed for ${outboxId}: ${message}`);
      return { ok: false, outboxId, error: message };
    }
  }

  @OnWorkerEvent('failed')
  onFailed(job: Job<OutboxJobData> | undefined, err: Error) {
    this.logger.error(`Document email job ${job?.id ?? '?'} failed: ${err.message}`);
  }
}
