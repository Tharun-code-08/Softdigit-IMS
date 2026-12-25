import { Injectable, Logger } from '@nestjs/common';
import { firstOwnerId } from '../../common/auth/leaver-logins';
import { TenantContext } from '../../common/tenant/tenant-context';
import { companyToday } from '../../common/utils/tenant-today';
import { PrismaService } from '../../prisma/prisma.service';
import { PATIENT } from '../hr-setup/hr-setup-changes';
import { firstOpenDay } from '../hr-setup/refusals';
import { recountLeave } from './leave-recount';
import { loadLeaves, lockLeave, touching } from './leave.loader';

type Unlike = { companyId: string; employeeId: string; typeId: string; day: string };

/** Looks after the leave that is recorded, for every company, whether leave is switched on or not. Called with system access. */
@Injectable()
export class LeaveUpkeepService {
  private readonly logger = new Logger(LeaveUpkeepService.name);

  constructor(private readonly prisma: PrismaService) {}

  /** After a start: an older server may have changed a roster, a holiday or a job without counting the leave again. */
  async countAgain(): Promise<void> {
    for (const { companyId } of await this.prisma.hrLeaveRequest.groupBy({ by: ['companyId'], orderBy: { companyId: 'asc' } })) {
      try {
        await TenantContext.run({ companyId, inRLSTx: false, systemAccess: false }, () => this.countAgainOf(companyId));
      } catch (error) {
        // One must not keep the others waiting.
        this.logger.error(`The leave of company ${companyId} was not counted again: ${error instanceof Error ? error.message : String(error)}`);
      }
    }
  }

  private async countAgainOf(companyId: string): Promise<void> {
    const days = { from: firstOpenDay(await companyToday(this.prisma, companyId)), to: null };
    const leaves = await loadLeaves(this.prisma, companyId, { ...touching(days), request: { status: 'APPROVED' } });
    const employeeIds = [...new Set(leaves.map(({ employeeId }) => employeeId))];
    if (!employeeIds.length) return;
    await this.prisma.$transaction(async (tx) => {
      await lockLeave(tx, companyId, employeeIds);
      await recountLeave(tx, { companyId, employeeIds, days: [days], by: () => firstOwnerId(tx, companyId) });
    }, PATIENT);
  }

  /**
   * Compares what the ledger says was taken with the paid halves that are stored. They can only differ through a mistake in the
   * program, so this repairs nothing. Answers on how many days they differ.
   */
  async check(): Promise<number> {
    const unlike = await this.prisma.$queryRaw<Unlike[]>`
      SELECT company_id AS "companyId", employee_id AS "employeeId", type_id AS "typeId", to_char(day, 'YYYY-MM-DD') AS day FROM (
        SELECT company_id, employee_id, type_id, day, days FROM hr_leave_lines WHERE kind IN ('TAKEN', 'RETURNED')
        UNION ALL
        SELECT d.company_id, d.employee_id, d.type_id, d.date, 0.5 FROM hr_leave_days d JOIN hr_leave_types t ON t.id = d.type_id WHERE d.paid AND t.kind NOT IN ('MATERNITY', 'UNPAID')
      ) both_sides
      GROUP BY company_id, employee_id, type_id, day HAVING sum(days) <> 0
      ORDER BY 1, 2, 3, 4 LIMIT 100`;
    for (const { companyId, employeeId, typeId, day } of unlike) this.logger.error(`The leave lines do not fit the days of leave: company ${companyId}, employee ${employeeId}, type ${typeId}, ${day}`);
    return unlike.length;
  }
}
