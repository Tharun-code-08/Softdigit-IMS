import { Injectable } from '@nestjs/common';
import { AuditAction } from '@prisma/client';
import { HrOffice } from '../../common/auth/hr-office.service';
import { contentOf, fileName, htmlOf, TYPES, type TableFile } from '../../common/spreadsheets/table-file';
import type { RequestUser } from '../../common/types/request-user';
import { businessDate } from '../../common/utils/business-date';
import { PrismaService } from '../../prisma/prisma.service';
import { clockTime } from '../attendance/day-changes';
import { companyName, openForHr, reportDays, shopName } from '../attendance/people';
import { isSearched } from '../attendance/report-lines';
import type { ReportDto, ReportFileDto } from '../attendance/reports.dto';
import { AuditService } from '../audit/audit.service';
import { recordHrChange } from '../employees/hr-history';
import { NO_SHOP } from '../hr-setup/roster.dto';
import { formatDay } from '../payroll/pay-lines';
import { upToDate, type JobState } from './job-state';
import { PERSON, statesOf } from './job-store';
import { byDay, JOINERS_LEAVERS, stepsIn, tableOf, TITLE, type JoinerLeaverLine } from './joiners-leavers';
import type { JoinersLeaversAboutDto } from './joiners-leavers.dto';

type Answer = { data: JoinerLeaverLine[]; meta: JoinersLeaversAboutDto };
type Read = Answer & { from: Date; to: Date; shop: string | null; companyId: string; timeZone: string; now: Date };

/** Who joined and who left in a period, each with the job of that day. It shows no pay, so people whose pay is hidden are in it too. */
@Injectable()
export class JoinersLeaversService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly audit: AuditService,
    private readonly hrOffice: HrOffice,
  ) {}

  async list(user: RequestUser, asked: ReportDto): Promise<Answer> {
    const { data, meta } = await this.read(user, asked);
    return { data, meta };
  }

  /** The lines in the history and the log come first: without them, no file. */
  async file(user: RequestUser, { format, search: typed, ...asked }: ReportFileDto): Promise<TableFile> {
    const search = typed?.trim() || null;
    const { data, from, to, shop, companyId, timeZone, now } = await this.read(user, asked);
    const lines = data.filter((line) => isSearched(line, search ?? ''));
    const table = tableOf(lines);
    const content = await contentOf(table, format, TITLE, async () =>
      htmlOf(table, { company: await companyName(this.prisma, companyId), title: TITLE, from: formatDay(from), to: formatDay(to), shop, search, made: clockTime(now, timeZone)! }));
    const people = new Set(lines.map(({ employeeId }) => employeeId)).size;
    await this.prisma.$transaction((tx) =>
      recordHrChange(tx, user, { action: 'STAFF_EXPORTED', changes: [{ field: 'period', to: `${formatDay(from)} to ${formatDay(to)}` }, { field: 'employeeCount', to: String(people) }] }),
    );
    await this.audit.logRequired({
      companyId, userId: user.id, action: AuditAction.EXPORT_REPORT, entityType: 'EMPLOYEE',
      newValues: { report: JOINERS_LEAVERS, format, from: formatDay(from), to: formatDay(to), ...(asked.shopId && { shopId: asked.shopId }), ...(search && { searched: true }), people },
    });
    return { name: fileName(JOINERS_LEAVERS, from, to, format), type: TYPES[format], content };
  }

  private async read(user: RequestUser, { from, to, shopId }: ReportDto): Promise<Read> {
    const { companyId, now, timeZone } = await openForHr(this.prisma, this.hrOffice, user);
    const today = businessDate(now, timeZone);
    const [first, last] = reportDays({ from, to }, today);
    const shop = await shopName(this.prisma, companyId, shopId);
    const inPeriod = { gte: first, lte: last };
    const [people, noJoiningDay, noLastDay] = await Promise.all([
      this.prisma.employee.findMany({ where: { companyId, OR: [{ joiningDate: inPeriod }, { exitDate: inPeriod }] }, select: { ...PERSON, employeeCode: true } }),
      this.prisma.employee.count({ where: { companyId, joiningDate: null, OR: [{ isActive: true, status: { not: 'EXITED' } }, { exitDate: inPeriod }] } }),
      this.prisma.employee.count({ where: { companyId, exitDate: null, OR: [{ isActive: false }, { status: 'EXITED' }] } }),
    ]);
    const stored = await statesOf(this.prisma, { companyId, employeeId: { in: people.map(({ id }) => id) } }, people);
    // As it will be stored within the hour, as on the page of the person.
    const lines = await this.linesOf(companyId, stored.map((state) => upToDate(state, today, now)), new Map(people.map(({ id, employeeCode }) => [id, employeeCode])), first, last);
    const data = lines.filter((line) => !shopId || (shopId === NO_SHOP ? !line.shop : line.shop?.id === shopId)).sort(byDay);
    return { data, meta: { to: formatDay(last), noJoiningDay, noLastDay }, from: first, to: last, shop, companyId, timeZone, now };
  }

  private async linesOf(companyId: string, states: JobState[], codes: Map<string, string>, from: Date, to: Date): Promise<JoinerLeaverLine[]> {
    const steps = states.flatMap((state) => stepsIn(state, from, to).map((step) => ({ ...step, person: state.person })));
    const within = (ids: (string | null)[]) => ({ in: [...new Set(ids.filter((id) => id !== null))] });
    const [shops, departments] = await Promise.all([
      this.prisma.shop.findMany({ where: { companyId, id: within(steps.map(({ job }) => job.shopId)) }, select: { id: true, shopName: true } }),
      this.prisma.department.findMany({ where: { companyId, id: within(steps.map(({ job }) => job.departmentId)) }, select: { id: true, name: true } }),
    ]);
    const shopOf = new Map(shops.map(({ id, shopName: name }) => [id, { id, name }]));
    const departmentOf = new Map(departments.map((department) => [department.id, department]));
    return steps.map(({ step, day, leaving, person, job: { shopId, departmentId, designation, employmentType } }) => ({
      employeeId: person.id, name: person.name, employeeCode: codes.get(person.id)!, step, day: formatDay(day),
      shop: (shopId && shopOf.get(shopId)) || null, department: (departmentId && departmentOf.get(departmentId)) || null, designation, employmentType, leaving,
    }));
  }
}
