import { Injectable, Logger } from '@nestjs/common';
import { firstOwnerId } from '../../common/auth/leaver-logins';
import { TenantContext } from '../../common/tenant/tenant-context';
import { companyToday } from '../../common/utils/tenant-today';
import { PrismaService } from '../../prisma/prisma.service';
import { PATIENT } from '../hr-setup/hr-setup-changes';
import { loadOpenDays } from '../hr-setup/month-lock';
import { leaveDifferences } from './leave-check';
import { giveDueCredits } from './leave-credits';
import { recountLeave } from './leave-recount';
import { loadApprovedLeave, lockLeave } from './leave.loader';

type GivenCredits = { credits: number; failed: number };
/** More of them say nothing new, and would fill the log. */
const MOST_TOLD = 50;

/** Gives everybody the days of leave that are due. A switch never changes a result, so nobody asks here whether leave is switched on. */
@Injectable()
export class LeaveCreditsService {
  private readonly logger = new Logger(LeaveCreditsService.name);

  constructor(private readonly prisma: PrismaService) {}

  /** For every company where leave has a first day, as that company; called with system access, which finds them. */
  async run(): Promise<GivenCredits> {
    const total: GivenCredits = { credits: 0, failed: 0 };
    total.failed = await this.inEach('given', async (companyId) => { total.credits += await giveDueCredits(this.prisma, companyId); });
    if (total.credits || total.failed) this.logger.log(`Days of leave: ${total.credits} credits given; ${total.failed} companies failed`);
    return total;
  }

  /**
   * Counts the leave of the open days again. After a start: an older server that ran in between changes the roster and the
   * holidays and does not know leave. Nothing is written where nothing differs.
   */
  async countAgain(): Promise<void> {
    await this.inEach('counted again', async (companyId) => {
      const from = (await loadOpenDays(this.prisma, companyId, await companyToday(this.prisma, companyId))).payFrom;
      const leaves = await loadApprovedLeave(this.prisma, companyId, { lastDay: { gte: from } });
      const employeeIds = [...new Set(leaves.map(({ employeeId }) => employeeId))];
      if (!employeeIds.length) return;
      await this.prisma.$transaction(async (tx) => {
        await lockLeave(tx, companyId, employeeIds);
        await recountLeave(tx, { companyId, employeeIds, days: [{ from, to: null }], by: () => firstOwnerId(tx, companyId) });
      }, PATIENT);
    });
  }

  /** Says in the log where the ledger and the days of leave disagree. Called with system access. */
  async check(): Promise<number> {
    const differences = await leaveDifferences(this.prisma, MOST_TOLD);
    for (const { companyId, employeeId, typeId, day, ledger, halves } of differences) {
      this.logger.error(`Leave of company ${companyId}, employee ${employeeId}, type ${typeId}, ${day}: the ledger says ${ledger}, the paid halves ${halves}`);
    }
    return differences.length;
  }

  /** As each company where leave has a first day. Answers how many failed. */
  private async inEach(done: string, work: (companyId: string) => Promise<void>): Promise<number> {
    let failed = 0;
    for (const { companyId } of await this.prisma.hrCompanyRule.groupBy({ by: ['companyId'], where: { key: 'LEAVE_FROM' }, orderBy: { companyId: 'asc' } })) {
      try {
        // Not with runJobAsCompany: days that are due do not hang on the plan of the company.
        await TenantContext.run({ companyId, inRLSTx: false, systemAccess: false }, () => work(companyId));
      } catch (error) {
        // One must not keep the others waiting. The next run tries again.
        failed += 1;
        this.logger.error(`The days of leave of company ${companyId} were not ${done}: ${error instanceof Error ? error.message : String(error)}`);
      }
    }
    return failed;
  }
}
