import { OnWorkerEvent, Processor, WorkerHost } from '@nestjs/bullmq';
import { Logger } from '@nestjs/common';
import { Job } from 'bullmq';
import { runJobAsCompany } from '../../common/tenant/job-tenant';
import { PrismaService } from '../../prisma/prisma.service';
import { DOCUMENT_WHATSAPP_QUEUE, type DocumentWhatsAppJob } from './document-whatsapp.constants';
import { DocumentWhatsAppService } from './document-whatsapp.service';

/** Sends queued customer documents on workspaces' own WhatsApp numbers, as the owning company. */
@Processor(DOCUMENT_WHATSAPP_QUEUE)
export class DocumentWhatsAppProcessor extends WorkerHost {
  private readonly logger = new Logger(DocumentWhatsAppProcessor.name);

  constructor(
    private readonly documents: DocumentWhatsAppService,
    private readonly prisma: PrismaService,
  ) {
    super();
  }

  process(job: Job<DocumentWhatsAppJob>) {
    return runJobAsCompany(
      'document whatsapp',
      async () =>
        (await this.prisma.documentWhatsAppOutbox.findUnique({ where: { id: job.data.outboxId }, select: { companyId: true } }))?.companyId,
      () => this.documents.process(job.data),
      this.logger,
    );
  }

  @OnWorkerEvent('failed')
  onFailed(job: Job<DocumentWhatsAppJob> | undefined, err: Error) {
    this.logger.error(`Document WhatsApp job ${job?.id ?? '?'} failed: ${err.message}`);
  }
}
