import { Injectable, Logger } from '@nestjs/common';
import { TenantContext } from '../../common/tenant/tenant-context';
import { PrismaService } from '../../prisma/prisma.service';
import { giveDueCredits } from './leave-credits';

type GivenCredits = { credits: number; failed: number };

/** Gives everybody the days of leave that are due. A switch never changes a result, so nobody asks here whether leave is switched on. */
@Injectable()
export class LeaveCreditsService {
  private readonly logger = new Logger(LeaveCreditsService.name);

  constructor(private readonly prisma: PrismaService) {}

  /** For every company where leave has a first day, as that company; called with system access, which finds them. */
  async run(): Promise<GivenCredits> {
    const total: GivenCredits = { credits: 0, failed: 0 };
    for (const { companyId } of await this.prisma.hrCompanyRule.groupBy({ by: ['companyId'], where: { key: 'LEAVE_FROM' }, orderBy: { companyId: 'asc' } })) {
      try {
        // Not with runJobAsCompany: days that are due do not hang on the plan of the company.
        total.credits += await TenantContext.run({ companyId, inRLSTx: false, systemAccess: false }, () => giveDueCredits(this.prisma, companyId));
      } catch (error) {
        // One must not keep the others waiting. The next run tries again.
        total.failed += 1;
        this.logger.error(`The days of leave of company ${companyId} were not given: ${error instanceof Error ? error.message : String(error)}`);
      }
    }
    if (total.credits || total.failed) this.logger.log(`Days of leave: ${total.credits} credits given; ${total.failed} companies failed`);
    return total;
  }
}
