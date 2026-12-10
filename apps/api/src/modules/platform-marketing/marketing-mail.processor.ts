import { Processor, WorkerHost } from '@nestjs/bullmq';
import { Job } from 'bullmq';
import { TenantContext } from '../../common/tenant/tenant-context';
import { MarketingCampaignService } from './marketing-campaign.service';
import { MARKETING_MAIL_QUEUE, MARKETING_SEND_RATE_PER_SECOND } from './marketing.constants';

/**
 * Sends campaign emails one at a time, at most MARKETING_SEND_RATE_PER_SECOND a second. A job never throws:
 * a failed email is recorded on its recipient and not tried again by itself (a repeat could reach someone twice).
 */
@Processor(MARKETING_MAIL_QUEUE, { concurrency: 1, limiter: { max: MARKETING_SEND_RATE_PER_SECOND, duration: 1000 } })
export class MarketingMailProcessor extends WorkerHost {
  constructor(private readonly campaigns: MarketingCampaignService) {
    super();
  }

  process(job: Job<{ recipientId: string }>) {
    // Campaigns belong to no workspace: system access is explicit.
    return TenantContext.runWithSystemAccess(async () => ({ outcome: await this.campaigns.deliverRecipient(job.data.recipientId) }));
  }
}
