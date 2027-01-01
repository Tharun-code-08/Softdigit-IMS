import { BadRequestException, ForbiddenException, Injectable, NotFoundException } from '@nestjs/common';
import { AuditAction, CrmActivityType, CrmStageKind, Prisma } from '@prisma/client';
import { holdsPermission } from '../../../common/auth/permission-catalog';
import type { RequestUser } from '../../../common/types/request-user';
import { DEFAULT_TIME_ZONE, calendarDateIn, startOfDayIn, toDateOnly } from '../../../common/utils/business-date';
import { companyTimeZone } from '../../../common/utils/tenant-today';
import { PrismaService } from '../../../prisma/prisma.service';
import { AuditService } from '../../audit/audit.service';
import { type CrmScope, visibleDeals, visibleLeads, visibleMeetings, visibleTargets, visibleTasks, visibleTickets } from '../access/crm-access';
import { DEAL_ROW, dealJson } from '../deals/deals.service';
import { LEAD_ROW, LeadsService, leadJson } from '../leads/leads.service';
import { assertFeature } from '../setup/crm-features';
import type { CrmSetup } from '../setup/crm-setup.schema';
import { type Cell, type Column, type ReportContext, type ReportRow, REPORTS } from './report-defs';
import { REPORT_KEYS, type ReportKey } from './report-keys';

export type Period = { from?: string; to?: string };
const PAGE = 25;
const DAY = 86_400_000;
const BATCH = 5_000;

const day = (date: Date) => date.toISOString().slice(0, 10);
/** The day (YYYY-MM-DD) of an instant in the company's calendar. */
const dayIn = (instant: Date, timeZone: string) => day(toDateOnly(calendarDateIn(instant, timeZone)));

/** One figure of a row: counted, given as it is, or worked out from two others. */
function figure({ key, ratio, sum, plain, hours }: Column, counted: Record<string, number | null>, given: Record<string, number | null> = {}): number | null {
  const of = (other: string) => counted[other] ?? given[other] ?? 0;
  if (sum) return Math.round((of(sum[0]) + of(sum[1])) * 100) / 100;
  if (ratio) return of(ratio[1]) > 0 ? Math.round((of(ratio[0]) / of(ratio[1])) * 1000) / 10 : null;
  // No average of nothing.
  if (hours) return counted[key] ?? null;
  return plain ? (given[key] ?? null) : of(key);
}

@Injectable()
export class CrmReportsService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly leads: LeadsService,
    private readonly audit: AuditService,
  ) {}

  /** The reports this person may open. */
  async catalog(user: RequestUser) {
    const { scope, setup } = await this.leads.open(user);
    return this.shown(user, scope, setup).map((key) => ({ key, title: REPORTS[key].title, formula: REPORTS[key].formula, periodic: REPORTS[key].periodic }));
  }

  async run(user: RequestUser, key: string, period: Period = {}) {
    const { report, ctx, rows } = await this.build(user, key, period);
    const values = await Promise.all(rows.map((row) => this.values(ctx.setup, row)));
    const note = key === 'first_answer' ? await this.averageAnswer(rows[0]!.cells.leads!) : null;
    const columns = report.columns.filter((column) => !column.deals || ctx.setup.features.deals);
    return {
      key: key as ReportKey,
      title: report.title,
      formula: report.formula,
      from: report.periodic ? ctx.fromDay : null,
      to: report.periodic ? ctx.toDay : null,
      asOf: ctx.today,
      columns: columns.map((column) => ({ key: column.key, label: column.label, money: column.money === true, opens: !column.plain && !column.sum && !column.hours, ...(column.ratio ? { behind: column.ratio[0] } : {}) })),
      rows: rows.map((row, i) => ({
        key: row.key,
        label: row.label,
        money: row.money === true,
        values: Object.fromEntries(columns.map((column) => [column.key, figure(column, values[i]!, row.plain)])),
      })),
      note,
      // The leads the average is over.
      noteOpens: note ? { row: 'answered', column: 'leads' } : null,
    };
  }

  /** The leads or deals behind one figure. */
  async records(user: RequestUser, key: string, query: Period & { row: string; column: string; page?: number }) {
    const { rows } = await this.build(user, key, query);
    const cells = rows.find((row) => row.key === query.row)?.cells;
    // Only a column of the report: a name every object has, such as "constructor", would list without a filter.
    const cell = cells && Object.prototype.hasOwnProperty.call(cells, query.column) ? cells[query.column] : undefined;
    if (!cell) throw new NotFoundException('There are no records behind this');
    const page = query.page ?? 1;
    const paged = { orderBy: [{ createdAt: 'desc' as const }, { id: 'desc' as const }], skip: (page - 1) * PAGE, take: PAGE };
    if (cell.of === 'leads') {
      const [found, total] = await Promise.all([this.prisma.crmLead.findMany({ where: cell.where, include: LEAD_ROW, ...paged }), this.prisma.crmLead.count({ where: cell.where })]);
      const { hidden } = await this.leads.open(user);
      return { of: 'leads' as const, items: found.map((row) => leadJson(row, hidden)), total, page, limit: PAGE };
    }
    if (cell.of === 'tickets') {
      const [found, total] = await Promise.all([this.prisma.crmComplaint.findMany({ where: cell.where, include: { customer: { select: { customerName: true } }, contact: { select: { name: true } } }, ...paged }), this.prisma.crmComplaint.count({ where: cell.where })]);
      const people = new Map((await this.prisma.user.findMany({ where: { id: { in: found.flatMap((one) => one.ownerId ?? []) } }, select: { id: true, name: true, email: true } })).map((one) => [one.id, one.name ?? one.email]));
      return { of: 'tickets' as const, items: found.map((one) => ({ id: one.id, number: one.number, name: one.customer?.customerName ?? one.contact?.name ?? '', text: one.text.slice(0, 200), owner: one.ownerId ? (people.get(one.ownerId) ?? null) : null, dueAt: one.dueAt })), total, page, limit: PAGE };
    }
    const [found, total] = await Promise.all([this.prisma.crmDeal.findMany({ where: cell.where, include: DEAL_ROW, ...paged }), this.prisma.crmDeal.count({ where: cell.where })]);
    return { of: 'deals' as const, items: found.map(dealJson), total, page, limit: PAGE };
  }

  /** The table as rows for a file, with how it was worked out. Written to the audit trail. */
  async exportRows(user: RequestUser, key: string, period: Period) {
    const { setup } = await this.leads.open(user);
    assertFeature(setup, 'export');
    const report = await this.run(user, key, period);
    await this.audit.logTenant(user, { action: AuditAction.EXPORT, entityType: 'crm_report', metadata: { report: key, rows: report.rows.length } });
    return [
      [report.title],
      ['How it is counted', report.formula],
      report.from ? ['Days', `${report.from} to ${report.to}`] : ['As on', report.asOf],
      [],
      ['', ...report.columns.map((column) => column.label)],
      ...report.rows.map((row) => [row.label, ...report.columns.map((column) => String(row.values[column.key] ?? ''))]),
    ];
  }

  /** The follow-ups and expected deals of one month, of what this person may see. */
  async calendar(user: RequestUser, month?: string) {
    const { scope, setup } = await this.leads.open(user);
    const timeZone = (await companyTimeZone(this.prisma, scope.companyId)) ?? DEFAULT_TIME_ZONE;
    const chosen = month ?? dayIn(new Date(), timeZone).slice(0, 7);
    const first = `${chosen}-01`;
    const next = day(new Date(Date.UTC(Number(chosen.slice(0, 4)), Number(chosen.slice(5, 7)), 1)));
    const [followUps, expected, tasks, meetings] = await Promise.all([
      this.prisma.crmActivity.findMany({
        where: { type: CrmActivityType.FOLLOW_UP, dueAt: { gte: startOfDayIn(first, timeZone), lt: startOfDayIn(next, timeZone) }, lead: visibleLeads(scope) },
        select: { id: true, dueAt: true, doneAt: true, body: true, leadId: true, lead: { select: { contact: { select: { name: true } }, owner: { select: { name: true, email: true } } } } },
        orderBy: [{ dueAt: 'asc' }, { id: 'asc' }], take: 1000,
      }),
      setup.features.deals
        ? this.prisma.crmDeal.findMany({
          where: { AND: [visibleDeals(scope), { stageKind: CrmStageKind.OPEN, expectedOn: { gte: new Date(first), lt: new Date(next) } }] },
          select: { id: true, title: true, expectedOn: true, value: true, owner: { select: { name: true, email: true } } },
          orderBy: [{ expectedOn: 'asc' }, { id: 'asc' }], take: 500,
        })
        : [],
      this.prisma.crmTask.findMany({
        where: { AND: [visibleTasks(scope), { dueAt: { gte: startOfDayIn(first, timeZone), lt: startOfDayIn(next, timeZone) } }] },
        select: { id: true, title: true, dueAt: true, doneAt: true, assignee: { select: { name: true, email: true } } },
        orderBy: [{ dueAt: 'asc' }, { id: 'asc' }], take: 1000,
      }),
      setup.features.meetings
        ? this.prisma.crmMeeting.findMany({
          where: { AND: [visibleMeetings(scope), { state: { not: 'CANCELLED' }, startsAt: { gte: startOfDayIn(first, timeZone), lt: startOfDayIn(next, timeZone) } }] },
          select: { id: true, title: true, startsAt: true, state: true, host: { select: { name: true, email: true } } },
          orderBy: [{ startsAt: 'asc' }, { id: 'asc' }], take: 1000,
        })
        : [],
    ]);
    const who = (owner: { name: string | null; email: string } | null) => (owner ? (owner.name ?? owner.email) : null);
    return {
      month: chosen,
      timeZone,
      followUps: followUps.map((one) => ({ id: one.id, leadId: one.leadId, day: dayIn(one.dueAt!, timeZone), dueAt: one.dueAt!, done: one.doneAt !== null, name: one.lead.contact.name, note: one.body, owner: who(one.lead.owner) })),
      deals: expected.map((one) => ({ id: one.id, day: day(one.expectedOn!), title: one.title, value: one.value?.toString() ?? null, owner: who(one.owner) })),
      tasks: tasks.map((one) => ({ id: one.id, day: dayIn(one.dueAt, timeZone), title: one.title, done: one.doneAt !== null, owner: who(one.assignee) })),
      meetings: meetings.map((one) => ({ id: one.id, day: dayIn(one.startsAt, timeZone), startsAt: one.startsAt, title: one.title, done: one.state !== 'PLANNED', owner: who(one.host) })),
    };
  }

  // ── inside ────────────────────────────────────────────────────────────────

  /** Managers and salespeople see the reports the setup names; whoever sees the whole company sees all. */
  private shown(user: RequestUser, scope: CrmScope, setup: CrmSetup): ReportKey[] {
    const desk = setup.features.care && setup.features.serviceDesk && holdsPermission(user.permissions, 'shop:read');
    return REPORT_KEYS.filter((key) => (scope.company || setup.staffReports.includes(key)) && (!REPORTS[key].deals || setup.features.deals) && (!REPORTS[key].service || desk));
  }

  private async build(user: RequestUser, key: string, period: Period) {
    const { scope, setup } = await this.leads.open(user);
    assertFeature(setup, 'dashboard');
    if (!(REPORT_KEYS as readonly string[]).includes(key)) throw new NotFoundException('There is no such report');
    if (!this.shown(user, scope, setup).includes(key as ReportKey)) throw new ForbiddenException({ code: 'REPORT_NOT_SHARED', message: 'This report is not shown to you' });
    const timeZone = (await companyTimeZone(this.prisma, scope.companyId)) ?? DEFAULT_TIME_ZONE;
    const today = dayIn(new Date(), timeZone);
    const toDay = period.to ?? today;
    const fromDay = period.from ?? `${toDay.slice(0, 7)}-01`;
    if (fromDay > toDay) throw new BadRequestException('The first day is after the last');
    if (Date.parse(toDay) - Date.parse(fromDay) > 1100 * DAY) throw new BadRequestException('Choose at most three years');
    const ctx: ReportContext = { prisma: this.prisma, setup, leads: visibleLeads(scope), deals: visibleDeals(scope), targets: visibleTargets(scope), tickets: visibleTickets(scope), timeZone, fromDay, toDay, today };
    const report = REPORTS[key as ReportKey];
    return { report, ctx, rows: await report.rows(ctx) };
  }

  private async values(setup: CrmSetup, row: ReportRow): Promise<Record<string, number | null>> {
    const entries = await Promise.all(Object.entries(row.cells).map(async ([column, cell]) => [column, await this.value(setup, cell)] as const));
    return Object.fromEntries(entries);
  }

  private async value(setup: CrmSetup, cell: Cell): Promise<number | null> {
    if (cell.of === 'tickets') return cell.hours ? this.averageHours(cell.where) : this.prisma.crmComplaint.count({ where: cell.where });
    if (cell.of === 'leads') return this.prisma.crmLead.count({ where: cell.where });
    if (!cell.sum) return this.prisma.crmDeal.count({ where: cell.where });
    if (cell.sum === 'value') return (await this.prisma.crmDeal.aggregate({ where: cell.where, _sum: { value: true } }))._sum.value?.toNumber() ?? 0;
    const chance = (pipelineKey: string, stageKey: string) => setup.pipelines.find((one) => one.key === pipelineKey)?.stages.find((one) => one.key === stageKey)?.chance ?? 0;
    const sums = await this.prisma.crmDeal.groupBy({ by: ['pipelineKey', 'stageKey'], where: cell.where, _sum: { value: true }, orderBy: [{ pipelineKey: 'asc' }, { stageKey: 'asc' }] });
    return sums.reduce((total, one) => total.plus((one._sum?.value ?? new Prisma.Decimal(0)).times(chance(one.pipelineKey, one.stageKey)).dividedBy(100)), new Prisma.Decimal(0)).toDecimalPlaces(2).toNumber();
  }

  private async averageHours(where: Prisma.CrmComplaintWhereInput): Promise<number | null> {
    let [total, count, after] = [0, 0, undefined as string | undefined];
    for (;;) {
      const rows = await this.prisma.crmComplaint.findMany({ where: { AND: [where, { solvedAt: { not: null } }] }, select: { id: true, createdAt: true, solvedAt: true }, orderBy: { id: 'asc' }, take: BATCH, ...(after ? { cursor: { id: after }, skip: 1 } : {}) });
      for (const row of rows) [total, count] = [total + Math.max(0, row.solvedAt!.getTime() - row.createdAt.getTime()), count + 1];
      if (rows.length < BATCH) break;
      after = rows[rows.length - 1]!.id;
    }
    return count === 0 ? null : Math.round((total / count / 3_600_000) * 10) / 10;
  }

  /** The average time to the first talk, over the leads of the "talked to" row. */
  private async averageAnswer(cell: Cell): Promise<string | null> {
    if (cell.of !== 'leads') return null;
    let [total, count, after] = [0, 0, undefined as string | undefined];
    for (;;) {
      const rows = await this.prisma.crmLead.findMany({ where: cell.where, select: { id: true, enquiryAt: true, firstContactAt: true }, orderBy: { id: 'asc' }, take: BATCH, ...(after ? { cursor: { id: after }, skip: 1 } : {}) });
      for (const row of rows) [total, count] = [total + Math.max(0, row.firstContactAt!.getTime() - row.enquiryAt.getTime()), count + 1];
      if (rows.length < BATCH) break;
      after = rows[rows.length - 1]!.id;
    }
    if (count === 0) return null;
    const hours = total / count / 3_600_000;
    return hours < 48 ? `Average time to the first talk: ${Math.round(hours * 10) / 10} hours` : `Average time to the first talk: ${Math.round((hours / 24) * 10) / 10} days`;
  }
}
