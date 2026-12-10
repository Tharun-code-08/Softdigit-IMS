import { Processor, WorkerHost } from '@nestjs/bullmq';
import { Logger } from '@nestjs/common';
import { TenantContext } from '../../common/tenant/tenant-context';
import { SENDER_DOMAIN_QUEUE } from './own-domain.constants';
import { SenderDomainSesService } from './sender-domain-ses.service';

/** Looks across every workspace, so it runs with system access rather than as one company. */
@Processor(SENDER_DOMAIN_QUEUE)
export class SenderDomainProcessor extends WorkerHost {
  private readonly logger = new Logger(SenderDomainProcessor.name);

  constructor(private readonly domains: SenderDomainSesService) {
    super();
  }

  async process() {
    const result = await TenantContext.runWithSystemAccess(() => this.domains.checkPending());
    if (result.checked > 0) this.logger.log(`Checked ${result.checked} own-domain(s), ${result.verified} newly verified`);
    return result;
  }
}
