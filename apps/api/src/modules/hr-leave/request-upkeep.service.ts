import { Injectable, Logger } from '@nestjs/common';
import type { HrRequestKind, Prisma } from '@prisma/client';
import { lockPeople } from '../../common/auth/staff-phones';
import { TenantContext } from '../../common/tenant/tenant-context';
import { FeatureFlagsService } from '../../common/workflow-engine/ops/feature-flags.service';
import { PrismaService } from '../../prisma/prisma.service';
import { dueSteps, type DueStep, type UnansweredDays } from './request-clock';
import { filerOf, nextInstead, WITH_FILER, type Waiting } from './request-moves';
import { loadRequestPeople, type RequestPeople } from './request-people';
import { askedAgain, lockRequest, moveRequest } from './request-store';
import { whoHasIt, type WaitsFor } from './request-turn';

type Tx = Prisma.TransactionClient;
export type Upkeep = { changed: number; failed: number };
type Due = { next: WaitsFor | null; steps: DueStep[] };

/** What time and other changes do to requests that wait: reminders, HR in place of a manager who does not answer, and the Owner is told. It approves and refuses nothing. */
@Injectable()
export class RequestUpkeepService {
  private readonly logger = new Logger(RequestUpkeepService.name);

  constructor(
    private readonly prisma: PrismaService,
    private readonly flags: FeatureFlagsService,
  ) {}

  /** For every company, as that company; called with system access, which finds them. Two servers at once do no harm. */
  async run(now = new Date()): Promise<Upkeep> {
    const total: Upkeep = { changed: 0, failed: 0 };
    const attempt = async (what: string, work: () => Promise<void>) => {
      try {
        await work();
      } catch (error) {
        // One must not keep the others waiting. The next run tries again.
        total.failed += 1;
        this.logger.error(`${what} was not looked at: ${error instanceof Error ? error.message : String(error)}`);
      }
    };
    for (const { companyId } of await this.prisma.hrRequest.groupBy({ by: ['companyId'], where: { status: 'WAITING' }, orderBy: { companyId: 'asc' } })) {
      const ofCompany = async () => {
        const [isLeaveOn, isPermissionOn] = [await this.flags.isEnabled(companyId, 'hr-leave'), await this.flags.isEnabled(companyId, 'hr-permission')];
        // While a part is off its requests wait, and nobody can open them.
        const off: HrRequestKind[] = [...(isLeaveOn ? [] : ['LEAVE' as const]), ...(isPermissionOn ? [] : ['PERMISSION' as const])];
        const requests = await this.prisma.hrRequest.findMany({ where: { companyId, status: 'WAITING', kind: { notIn: off } }, include: WITH_FILER });
        const people = await loadRequestPeople(this.prisma, companyId, [...new Set(requests.map(({ employeeId }) => employeeId))]);
        for (const request of requests.filter((one) => isDue(whatIsDue(one, people, isLeaveOn, now)))) {
          await attempt(`Request ${request.id}`, async () => { if (await this.look(request, isLeaveOn, now)) total.changed += 1; });
        }
      };
      await attempt(`Company ${companyId}`, () => TenantContext.run({ companyId, inRLSTx: false, systemAccess: false }, ofCompany));
    }
    if (total.changed || total.failed) this.logger.log(`Requests of staff: ${total.changed} reminded or given to somebody else; ${total.failed} failed`);
    return total;
  }

  /** Read again behind the locks. */
  private look({ id, companyId, employeeId }: Waiting, isLeaveOn: boolean, now: Date): Promise<boolean> {
    return this.prisma.$transaction(async (tx) => {
      await lockPeople(tx, companyId, [employeeId]);
      await lockRequest(tx, companyId, id);
      const request = await tx.hrRequest.findFirst({ where: { id, status: 'WAITING' }, include: WITH_FILER });
      if (!request) return false;
      const people = await loadRequestPeople(tx, companyId, [employeeId]);
      const due = whatIsDue(request, people, isLeaveOn, now);
      await write(tx, request, people, due, now);
      return isDue(due);
    });
  }
}

const isDue = ({ next, steps }: Due) => next !== null || steps.length > 0;

function whatIsDue(request: Waiting, people: RequestPeople, isLeaveOn: boolean, now: Date): Due {
  // Without leave managers have no inbox.
  const next = nextInstead(request, people, isLeaveOn ? request.path! : 'HR_ONLY');
  if (!isLeaveOn || !request.unanswered) return { next, steps: [] };
  const { waitingAs, waitingSince, remindedAt, movedAt, ownerToldAt, unanswered } = request;
  return { next, steps: dueSteps({ waitsFor: next?.as ?? waitingAs!, waitingSince: waitingSince!, remindedAt, movedAt, ownerToldAt, days: unanswered as UnansweredDays }, now) };
}

async function write(tx: Tx, request: Waiting, people: RequestPeople, { next, steps }: Due, now: Date): Promise<void> {
  const { id } = request;
  // From before requests had somebody, or taken in by an older server: it says only that HR has it, so nothing moves for the person.
  const hasNobody = request.waitingAs === 'HR' && request.approverId === null;
  if (next && hasNobody) await tx.hrRequest.update({ where: { id }, data: { waitingAs: next.as, approverId: next.userId } });
  else if (next) await moveRequest(tx, request, next, { now, isUnanswered: false });
  const holder = next ? { ...request, waitingAs: next.as, approverId: next.userId } : request;
  if (steps.includes('MOVE')) {
    const filedBy = filerOf(request);
    const after = whoHasIt({ ...askedAgain(request, people.personOf(request.employeeId), filedBy), isPastManagers: true }, people.peopleOf(request.employeeId, filedBy)) ?? { as: 'OWNER' as const, userId: null };
    await moveRequest(tx, holder, after, { now, isUnanswered: true });
  }
  if (steps.includes('REMIND')) await tx.hrRequest.update({ where: { id }, data: { remindedAt: now } });
  if (steps.includes('TELL_OWNER')) await tx.hrRequest.update({ where: { id }, data: { ownerToldAt: now } });
}
