import { HttpException, Injectable, Logger } from '@nestjs/common';
import type { RequestUser } from '../../common/types/request-user';
import { requireCompanyId } from '../../common/utils/shop-scope';
import { FeatureFlagsService } from '../../common/workflow-engine/ops/feature-flags.service';
import { PrismaService } from '../../prisma/prisma.service';
import { AttendanceChangesService } from '../attendance/attendance-changes.service';
import { refused } from '../hr-setup/refusals';
import { PermissionDecisionsService } from '../hr-permission/permission-decisions.service';
import { permissionNotHere } from '../hr-permission/permission-refusals';
import type { DecidedLineDto, DecidedManyDto, DecideManyDto } from './decide-requests.dto';
import { LeaveDecisionsService } from './leave-decisions.service';
import { leaveOff } from './leave-refusals';
import { noSuchRequest } from './request-refusals';

/** What HR and the Owner decide on the Approvals page, one request after the other: one that fails does not stop the others. */
@Injectable()
export class DecideRequestsService {
  private readonly logger = new Logger(DecideRequestsService.name);

  constructor(
    private readonly prisma: PrismaService,
    private readonly flags: FeatureFlagsService,
    private readonly leave: LeaveDecisionsService,
    private readonly permission: PermissionDecisionsService,
    private readonly changes: AttendanceChangesService,
  ) {}

  async decide(user: RequestUser, { requests, decision, comment }: DecideManyDto): Promise<DecidedManyDto> {
    if (decision === 'REJECTED' && !comment) throw refused('comment', 'Write why. The person reads it.');
    const companyId = requireCompanyId(user);
    const asked = requests.map(({ id, seen }) => ({ id: id.toLowerCase(), seen }));
    const [rows, isLeaveOn, isPermissionOn] = await Promise.all([
     
      this.prisma.hrRequest.findMany({ where: { companyId, id: { in: asked.map(({ id }) => id) } }, select: { id: true, kind: true, employeeId: true, employee: { select: { name: true } } } }), this.flags.isEnabled(companyId, 'hr-leave'), this.flags.isEnabled(companyId, 'hr-permission'),
    ]);
    const rowOf = new Map(rows.map((row) => [row.id, row]));
    const corrections = asked.filter(({ id }) => rowOf.get(id)?.kind === 'CORRECTION').map(({ id }) => id);
    const answers = new Map<string, Pick<DecidedLineDto, 'ok' | 'code' | 'problem' | 'details'>>();
    if (corrections.length) {
      const { results } = await this.changes.decideRequests(user, { ids: corrections, decision, comment });
      results.forEach(({ ok, problem }, index) => answers.set(corrections[index], { ok, problem, code: null, details: null }));
    }
    for (const { id, seen } of asked.filter((one) => !answers.has(one.id))) {
      answers.set(id, await this.answerOf(async () => {
        const kind = rowOf.get(id)?.kind;
        if (kind === 'LEAVE' && !isLeaveOn) throw leaveOff();
        if (kind === 'PERMISSION' && !isPermissionOn) throw permissionNotHere();
        if (kind === 'LEAVE') await this.leave.decide(user, id, { decision, comment, seen });
        else if (kind === 'PERMISSION') await this.permission.decide(user, id, { decision, comment, seen });
        else throw noSuchRequest();
      }));
    }
    const results = asked.map(({ id }): DecidedLineDto => {
      const row = rowOf.get(id);
      return { id, kind: row?.kind ?? null, employeeId: row?.employeeId ?? null, name: row?.employee.name ?? '', ...answers.get(id)! };
    });
    return { done: results.filter(({ ok }) => ok).length, results };
  }

  private async answerOf(work: () => Promise<void>): Promise<Pick<DecidedLineDto, 'ok' | 'code' | 'problem' | 'details'>> {
    try {
      await work();
      return { ok: true, code: null, problem: null, details: null };
    } catch (error) {
      if (error instanceof HttpException && error.getStatus() < 500) {
        const { code, message, details } = error.getResponse() as { code?: string; message: string; details?: object };
        return { ok: false, code: code ?? null, problem: message, details: details ?? null };
      }
      // The ones before this one are saved, so the answer has to say what was done.
      this.logger.error('A decision about a request was not saved', error instanceof Error ? error.stack : String(error));
      return { ok: false, code: null, problem: 'This was not saved. Try it again.', details: null };
    }
  }
}
