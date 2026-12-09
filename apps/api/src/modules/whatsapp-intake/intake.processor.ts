import { Processor, WorkerHost } from '@nestjs/bullmq';
import { Logger } from '@nestjs/common';
import { Job } from 'bullmq';
import { runJobAsCompany } from '../../common/tenant/job-tenant';
import { IntakeService } from './intake.service';
import { WHATSAPP_INTAKE_QUEUE, type IntakeJob } from './intake.constants';

/** Runs the engine's jobs as the document's company (row-level security applies). */
@Processor(WHATSAPP_INTAKE_QUEUE)
export class IntakeProcessor extends WorkerHost {
  private readonly logger = new Logger(IntakeProcessor.name);

  constructor(private readonly engine: IntakeService) {
    super();
  }

  async process(job: Job<IntakeJob>): Promise<void> {
    const data = job.data;
    await runJobAsCompany(
      `whatsapp-intake ${data.kind}`,
      () => data.companyId,
      async () => {
        if (data.kind === 'inbound') return this.engine.handleInbound(data);
        if (data.kind === 'extract') return this.engine.handleExtract(data);
        if (data.kind === 'apply') return this.engine.handleApply(data, job.attemptsMade + 1 >= (job.opts.attempts ?? 1), job.attemptsMade > 0);
      },
      this.logger,
    );
  }
}
