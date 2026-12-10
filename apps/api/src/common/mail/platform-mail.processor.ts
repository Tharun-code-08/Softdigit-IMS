import { Processor, WorkerHost } from '@nestjs/bullmq';
import { Logger } from '@nestjs/common';
import { Job } from 'bullmq';
import { describeMailFailure, SuppressedRecipientError } from './mail-failure';
import { MailService, type PlatformMailArgs } from './mail.service';
import { PLATFORM_MAIL_ATTEMPTS, PLATFORM_MAIL_QUEUE } from './platform-mail.constants';
import { TenantContext } from '../tenant/tenant-context';

/** A platform mail that waits in the queue: everything but files, which are not kept in the queue. */
export type QueuedPlatformMail = Omit<PlatformMailArgs, 'attachments' | 'sensitive'>;

/**
 * Sends the platform's own non-urgent mail (notices about a workspace, alerts to the operators) in
 * the background, so a provider outage delays it instead of losing it. It is logged once, with how
 * it ended. Codes and links are never queued: they go out at once and wait for nobody.
 */
@Processor(PLATFORM_MAIL_QUEUE)
export class PlatformMailProcessor extends WorkerHost {
  private readonly logger = new Logger(PlatformMailProcessor.name);

  constructor(private readonly mail: MailService) {
    super();
  }

  process(job: Job<QueuedPlatformMail>) {
    // Platform mail belongs to no workspace: system access is explicit (#239).
    return TenantContext.runWithSystemAccess(() => this.handle(job));
  }

  private async handle(job: Job<QueuedPlatformMail>) {
    const attempts = job.opts.attempts ?? PLATFORM_MAIL_ATTEMPTS;
    const attempt = job.attemptsMade + 1;
    try {
      const delivery = await this.mail.deliverPlatformMail(job.data);
      await this.mail.logPlatformMail(job.data, { status: 'SENT', delivery, attempts: attempt });
      return { ok: true };
    } catch (err) {
      const failure = describeMailFailure(err);
      const last = !failure.retry || attempt >= attempts;
      if (!last) {
        this.logger.warn(`Platform email to ${job.data.to} failed (attempt ${attempt} of ${attempts}): ${failure.message}`);
        throw err;
      }
      await this.mail.logPlatformMail(job.data, {
        status: err instanceof SuppressedRecipientError ? 'SUPPRESSED' : 'FAILED',
        error: err,
        attempts: attempt,
      });
      this.logger.error(`Platform email to ${job.data.to} was not sent: ${failure.message}`);
      return { ok: false, error: failure.message };
    }
  }
}
