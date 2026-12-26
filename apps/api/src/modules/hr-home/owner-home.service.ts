import { Injectable } from '@nestjs/common';
import { type Employee, Prisma, RoleName } from '@prisma/client';
import { TenantContext } from '../../common/tenant/tenant-context';
import type { RequestUser } from '../../common/types/request-user';
import { businessDate } from '../../common/utils/business-date';
import { PrismaService } from '../../prisma/prisma.service';
import { ACCOUNT_ACTIONS, BANK_FIELDS, type HrAction, type HrChange } from '../employees/hr-history';
import { formatDay, parseDay } from '../payroll/pay-lines';
import { statesOf } from '../payroll/payments/payment-store';
import { type ListedRun, PayrollService } from '../payroll/payroll.service';
import { lastApproval, lateRun, leftBy, listOf, LONGEST, newestRun, runsIn, sameNumbers } from './home-facts';
import type { HomeOwnerDto } from './home.dto';

type Person = Pick<Employee, 'id' | 'name' | 'status' | 'isActive' | 'phone'>;
/** No total is hidden from the Owner. */
type OwnersRun = ListedRun & { netTotal: Prisma.Decimal };
type Asked = { companyId: string; now: Date; timeZone: string; /** The hidden ones too: only the Owner asks. */ everybody: Person[] };

const anyOf = (changes: HrChange[]): Prisma.HrHistoryWhereInput => ({ OR: changes.map((change) => ({ changes: { array_contains: [change] } })) });
const fields = (...names: string[]) => anyOf(names.map((field) => ({ field })));
/** The same changes as ownerAlertKinds in hr-history.ts, but those of somebody new are only "new". */
const BANK = { action: { in: ['EMPLOYEE_CHANGED', ...ACCOUNT_ACTIONS] satisfies HrAction[] }, ...fields(...BANK_FIELDS) } satisfies Prisma.HrHistoryWhereInput;
const PAY = { OR: [{ action: { in: ['PAY_SET', 'PAY_ENDED', 'PAY_TAKEN_OUT'] satisfies HrAction[] } }, { action: 'EMPLOYEE_CHANGED', ...fields('basicSalary', 'payType') }] } satisfies Prisma.HrHistoryWhereInput;
const LEFT = { action: { not: 'EMPLOYEE_ADDED' satisfies HrAction }, ...anyOf([{ field: 'status', to: 'EXITED' }, { field: 'isActive', to: 'false' }]) } satisfies Prisma.HrHistoryWhereInput;
const SET_UP: HrAction[] = [
  'SETTING_SET', 'SETTING_TAKEN_BACK', 'SHOP_RULES_CHANGED',
  'SHIFT_ADDED', 'SHIFT_RENAMED', 'SHIFT_TIMES_CHANGED', 'SHIFT_CHANGE_TAKEN_BACK', 'SHIFT_ARCHIVED', 'SHIFT_RESTORED',
  'HOLIDAY_ADDED', 'HOLIDAY_CHANGED', 'HOLIDAY_REMOVED',
];

/** What the Owner looks at before the yes to a payroll run. Only the totals of the runs are amounts: the lists name people, never what changed. */
@Injectable()
export class OwnerHomeService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly payroll: PayrollService,
  ) {}

  async blocks(user: RequestUser, { companyId, now, timeZone, everybody }: Asked): Promise<Omit<HomeOwnerDto, 'leaverLogins'>> {
    // The newest run and the last approval are those of the whole staff, so they know nothing of the Owner's own runs.
    const [runs, all] = (await Promise.all([this.payroll.listRuns(user), this.payroll.listRuns(user, { types: 'ALL' })])) as OwnersRun[][];
    const { at, month } = lastApproval(runs, now);
    const since = { companyId, createdAt: { gt: at } };
    const byId = new Map(everybody.map((person) => [person.id, person]));
    const [added, bank, pay, left, ended, hrChanged, late, needsYou] = await Promise.all([
      this.changed({ ...since, action: 'EMPLOYEE_ADDED' }, byId),
      this.changed({ ...since, ...BANK }, byId),
      this.changed({ ...since, ...PAY }, byId),
      this.prisma.hrHistory.findMany({ where: { ...since, ...LEFT }, orderBy: [{ createdAt: 'desc' }, { id: 'desc' }], select: { employeeId: true, changes: true } }),
      this.prisma.hrHistory.findMany({ where: { ...since, action: 'COMPONENT_CHANGED', ...fields('lastDay') }, orderBy: [{ createdAt: 'desc' }, { id: 'desc' }], select: { changes: true } }),
      this.hrChanged(companyId, since),
      this.late(all, { now, timeZone }),
      this.named(all, runsIn(all, 'REVIEW')),
    ]);
    const numbers = sameNumbers(everybody);
    const endedParts = partsEnded(ended.map(({ changes }) => changes as HrChange[]));
    return {
      needsYou, run: newestRun(runs), late,
      since: { at: at.toISOString(), day: formatDay(businessDate(at, timeZone)), month },
      look: {
        added, left: listOf(leftBy(left, byId)), bank, pay,
        endedParts: { count: endedParts.length, parts: endedParts.slice(0, LONGEST) },
        sameNumber: { count: numbers.length, numbers: numbers.slice(0, LONGEST).map(listOf) },
      },
      hrChanged,
    };
  }

  /** A run of the payroll of before is late as soon as it is approved, because it is paid as a whole. */
  private async late(all: readonly OwnersRun[], { now, timeZone }: Pick<Asked, 'now' | 'timeZone'>): Promise<HomeOwnerDto['late']> {
    const approved = all.filter(({ status }) => status === 'APPROVED');
    const full = approved.filter(({ method }) => method === 'FULL').map(({ id }) => id);
    const states = await statesOf(this.prisma, full, true);
    const today = businessDate(now, timeZone);
    const rows = approved.flatMap((run) => {
      if (run.method !== 'FULL') return runsIn([run], 'APPROVED');
      return lateRun(run, { states: states.get(run.id) ?? [], due: run.payDue ? parseDay(run.payDue) : null, approvedOn: businessDate(run.approvedAt ?? now, timeZone) }, today) ?? [];
    });
    return this.named(all, rows);
  }

  /** These rows with the kind of their run, and with the name of whoever a run is made for because they leave. */
  private async named<Row extends { id: string }>(all: readonly OwnersRun[], rows: Row[]) {
    const typeOf = new Map(all.map(({ id, type }) => [id, type]));
    const leavers = rows.filter(({ id }) => typeOf.get(id) === 'LEAVER').map(({ id }) => id);
    const slips = leavers.length ? await this.prisma.payslip.findMany({ where: { runId: { in: leavers } }, distinct: ['runId', 'employeeId'], orderBy: { id: 'asc' }, select: { runId: true, employee: { select: { name: true } } } }) : [];
    return rows.map((row) => ({ ...row, type: typeOf.get(row.id)!, ...(leavers.includes(row.id) && { people: slips.filter(({ runId }) => runId === row.id).map(({ employee }) => employee.name) }) }));
  }

  /** The people of these lines, each once, the newest change first. */
  private async changed(where: Prisma.HrHistoryWhereInput, byId: ReadonlyMap<string, Person>) {
    const rows = await this.prisma.hrHistory.groupBy({ by: ['employeeId'], where: { ...where, employeeId: { not: null } }, _max: { createdAt: true }, orderBy: { _max: { createdAt: 'desc' } } });
    return listOf(rows.flatMap(({ employeeId }) => byId.get(employeeId!) ?? []));
  }

  /** An Owner is one by the role now, and also after their login here has ended: nobody kept the role of that day. */
  private async hrChanged(companyId: string, since: Prisma.HrHistoryWhereInput): Promise<HomeOwnerDto['hrChanged']> {
    const owners = await this.prisma.companyMembership.findMany({ where: { companyId, role: { name: RoleName.OWNER } }, select: { userId: true } });
    const where = { ...since, action: { in: SET_UP }, actorId: { notIn: owners.map(({ userId }) => userId) } } satisfies Prisma.HrHistoryWhereInput;
    const [count, lines] = await Promise.all([
      this.prisma.hrHistory.count({ where }),
      this.prisma.hrHistory.findMany({ where, orderBy: [{ createdAt: 'desc' }, { id: 'desc' }], take: LONGEST, select: { id: true, action: true, actorId: true, createdAt: true, changes: true } }),
    ]);
    // Also somebody whose login here has ended since. The ids come from this company's own history.
    const actors = await TenantContext.runWithSystemAccess(() => this.prisma.user.findMany({ where: { id: { in: lines.map(({ actorId }) => actorId) } }, select: { id: true, name: true } }));
    const nameOf = new Map(actors.map(({ id, name }) => [id, name]));
    return {
      count,
      lines: lines.map(({ id, action, actorId, createdAt, changes }) => ({ id, action, thing: (changes as HrChange[])[0]?.to ?? null, by: nameOf.get(actorId) ?? 'A former user', at: createdAt.toISOString() })),
    };
  }
}

/** Each component once, with its newest last day. `lines`: the newest first. */
function partsEnded(lines: HrChange[][]): { part: string; lastDay: string }[] {
  const lastDays = new Map<string, string>();
  for (const changes of lines) {
    const toOf = (field: string) => changes.find((change) => change.field === field)?.to;
    const [part, lastDay] = [toOf('component'), toOf('lastDay')];
    if (part && lastDay && !lastDays.has(part)) lastDays.set(part, lastDay);
  }
  return [...lastDays].map(([part, lastDay]) => ({ part, lastDay }));
}
