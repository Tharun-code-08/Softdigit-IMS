import { BadRequestException, ForbiddenException, HttpException, Injectable, NotFoundException } from '@nestjs/common';
import { AuditAction, type CrmReport, MembershipStatus, Prisma, RoleName } from '@prisma/client';
import { holdsPermission } from '../../../common/auth/permission-catalog';
import type { RequestUser } from '../../../common/types/request-user';
import { DEFAULT_TIME_ZONE, calendarDateIn, startOfDayIn, toDateOnly } from '../../../common/utils/business-date';
import { requireCompanyId } from '../../../common/utils/shop-scope';
import { companyTimeZone } from '../../../common/utils/tenant-today';
import { PrismaService } from '../../../prisma/prisma.service';
import { AuditService } from '../../audit/audit.service';
import { visibleDeals, visibleLeads } from '../access/crm-access';
import { refNames } from '../leads/field-refs';
import { LEAD_ROW, LeadsService, leadJson } from '../leads/leads.service';
import { assertFeature } from '../setup/crm-features';
import type { CrmSetup } from '../setup/crm-setup.schema';
import { type Definition, daysOf, readDefinition, type Table, tabulate, usable } from './report-definition';
import { type Dataset, dealRecord, isHidden, leadRecord, type ReportRecord, reportFields } from './report-fields';
import { type Format, reportFile } from './report-file';
import { LIMITS, timed } from './report-limits';
import { nextSend, type Schedule, scheduleSchema } from './report-schedule';
import type { SaveReportDto } from './saved-reports.dto';

const DAY = 86_400_000;
const TOO_MANY = 'There are too many records for one report. Choose fewer days.';

/**
 * Reports a company builds for itself (#1097). A report is only a description; every run of it is worked out with the
 * rights of whoever is reading, whoever made it.
 */
@Injectable()
export class SavedReportsService {
  private running = 0;
  private readonly waiting: (() => void)[] = [];

  constructor(
    private readonly prisma: PrismaService,
    private readonly leads: LeadsService,
    private readonly audit: AuditService,
  ) {}

  /** Who may open it: whoever made it, whoever may change the CRM setup, and the roles it is shared with. */
  mayOpen(user: RequestUser, report: Pick<CrmReport, 'createdById' | 'sharedRoles'>): boolean {
    return this.mayChange(user, report) || report.sharedRoles.includes(user.role);
  }

  private mayChange(user: RequestUser, report: Pick<CrmReport, 'createdById'>): boolean {
    return report.createdById === user.id || holdsPermission(user.permissions, 'crm_config:write');
  }

  private async open(user: RequestUser) {
    const found = await this.leads.open(user);
    assertFeature(found.setup, 'reportBuilder');
    return found;
  }

  async fields(user: RequestUser, dataset: Dataset) {
    const { setup, hidden } = await this.open(user);
    this.assertDataset(setup, dataset);
    return reportFields(setup, dataset, hidden);
  }

  /** The people a report can be emailed to. */
  async people(user: RequestUser) {
    await this.open(user);
    const rows = await this.prisma.companyMembership.findMany({
      where: { companyId: requireCompanyId(user), status: MembershipStatus.ACTIVE, role: { name: { not: RoleName.STAFF } } },
      select: { user: { select: { id: true, name: true, email: true, isActive: true } } },
    });
    return rows.flatMap((row) => (row.user.isActive ? [{ id: row.user.id, name: row.user.name || row.user.email }] : [])).sort((a, b) => a.name.localeCompare(b.name));
  }

  async list(user: RequestUser, dashboard = false) {
    const { setup, hidden } = await this.open(user);
    const rows = await this.prisma.crmReport.findMany({ where: { companyId: requireCompanyId(user), ...(dashboard ? { onDashboard: true } : {}) }, orderBy: [{ name: 'asc' }, { id: 'asc' }], take: LIMITS.saved });
    // One that this person cannot run is not listed, so its box does not stand on their dashboard either.
    return rows.filter((row) => this.mayOpen(user, row) && this.runs(user, row, setup, hidden)).map((row) => this.json(user, row, hidden));
  }

  private runs(user: RequestUser, row: CrmReport, setup: CrmSetup, hidden: ReadonlySet<string>): boolean {
    try {
      const definition = readDefinition(row.definition);
      if (definition.dataset === 'deals' && !setup.features.deals) return false;
      usable(definition, reportFields(setup, definition.dataset, hidden), hidden);
      return true;
    } catch (error) {
      // One that names a field since switched off stays for those who can put it right.
      return !(error instanceof ForbiddenException) && this.mayChange(user, row);
    }
  }

  private json(user: RequestUser, row: CrmReport, hidden: ReadonlySet<string>) {
    const mine = this.mayChange(user, row);
    return {
      id: row.id,
      name: row.name,
      onDashboard: row.onDashboard,
      mayChange: mine,
      // What it is made of and to whom it goes are for those who may change it: the names in it can name a hidden field.
      ...(mine ? { definition: this.shownDefinition(row.definition, hidden), sharedRoles: row.sharedRoles, schedule: row.schedule as Schedule | null, lastSentAt: row.lastSentAt, lastSendNote: row.lastSendNote } : {}),
    };
  }

  /** Without the columns its reader may not see. One hidden anywhere else keeps the report out of their list altogether. */
  private shownDefinition(stored: unknown, hidden: ReadonlySet<string>): Definition {
    const definition = stored as Definition;
    const period = isHidden(hidden, definition.period.field) ? { ...definition.period, field: 'added' } : definition.period;
    return { ...definition, columns: definition.columns.filter((key) => !isHidden(hidden, key)), period };
  }

  private async find(user: RequestUser, id: string): Promise<CrmReport> {
    const row = await this.prisma.crmReport.findFirst({ where: { id, companyId: requireCompanyId(user) } });
    if (!row || !this.mayOpen(user, row)) throw new NotFoundException('There is no such report');
    return row;
  }

  private async data(user: RequestUser, dto: Partial<SaveReportDto>) {
    const { setup, hidden, scope } = await this.open(user);
    const data: Prisma.CrmReportUncheckedUpdateInput = {};
    if (dto.name !== undefined) data.name = dto.name;
    if (dto.sharedRoles !== undefined) data.sharedRoles = [...new Set(dto.sharedRoles)];
    if (dto.onDashboard !== undefined) data.onDashboard = dto.onDashboard;
    if (dto.definition !== undefined) {
      const definition = readDefinition(dto.definition);
      this.assertDataset(setup, definition.dataset);
      // Whoever writes it may only name what they see themselves.
      usable(definition, reportFields(setup, definition.dataset, hidden), hidden);
      if (definition.columns.some((key) => !reportFields(setup, definition.dataset, hidden).some((one) => one.key === key))) throw new ForbiddenException({ code: 'FIELD_HIDDEN', message: 'Your role does not see one of these columns' });
      data.definition = definition as unknown as Prisma.InputJsonValue;
    }
    if (dto.schedule === null) Object.assign(data, { schedule: Prisma.DbNull, nextSendAt: null });
    else if (dto.schedule !== undefined) {
      assertFeature(setup, 'export');
      if (!holdsPermission(user.permissions, 'crm_lead:export')) throw new ForbiddenException('Sending a report needs the right to export');
      const read = scheduleSchema.safeParse(dto.schedule);
      if (!read.success) throw new BadRequestException('Choose how often, at what hour and to whom');
      const recipients = [...new Set(read.data.recipients)];
      const members = await this.prisma.companyMembership.count({ where: { companyId: scope.companyId, status: MembershipStatus.ACTIVE, userId: { in: recipients } } });
      if (members !== recipients.length) throw new BadRequestException('A report goes only to people of this company');
      const schedule = { ...read.data, recipients };
      const timeZone = (await companyTimeZone(this.prisma, scope.companyId)) ?? DEFAULT_TIME_ZONE;
      Object.assign(data, { schedule, nextSendAt: nextSend(schedule, new Date(), timeZone), lastSendNote: null });
    }
    return { data, hidden };
  }

  async create(user: RequestUser, dto: SaveReportDto) {
    const { data, hidden } = await this.data(user, dto);
    const companyId = requireCompanyId(user);
    if ((await this.prisma.crmReport.count({ where: { companyId } })) >= LIMITS.saved) throw new BadRequestException(`A company keeps at most ${LIMITS.saved} reports`);
    const row = await this.prisma.crmReport.create({ data: { ...(data as { name: string; definition: Prisma.InputJsonValue }), companyId, createdById: user.id } });
    await this.audit.logTenant(user, { action: AuditAction.CREATE, entityType: 'crm_report', entityId: row.id, metadata: { name: row.name } });
    return this.json(user, row, hidden);
  }

  async change(user: RequestUser, id: string, dto: SaveReportDto) {
    const held = await this.find(user, id);
    if (!this.mayChange(user, held)) throw new ForbiddenException('Only whoever made this report, or the owner, changes it');
    const { data, hidden } = await this.data(user, dto);
    const row = await this.prisma.crmReport.update({ where: { id: held.id }, data });
    await this.audit.logTenant(user, { action: AuditAction.UPDATE, entityType: 'crm_report', entityId: row.id, metadata: { name: row.name, sharedRoles: row.sharedRoles } });
    return this.json(user, row, hidden);
  }

  async remove(user: RequestUser, id: string) {
    await this.open(user);
    const held = await this.find(user, id);
    if (!this.mayChange(user, held)) throw new ForbiddenException('Only whoever made this report, or the owner, removes it');
    await this.prisma.crmReport.delete({ where: { id: held.id } });
    await this.audit.logTenant(user, { action: AuditAction.DELETE, entityType: 'crm_report', entityId: held.id, metadata: { name: held.name } });
    return { removed: true };
  }

  async run(user: RequestUser, id: string) {
    await this.open(user);
    const row = await this.find(user, id);
    return this.shown(await this.slot(LIMITS.waitMs, () => this.work(user, readDefinition(row.definition))), row.name);
  }

  async preview(user: RequestUser, definition: unknown) {
    const read = readDefinition(definition);
    return this.shown(await this.slot(LIMITS.waitMs, () => this.work(user, read)), 'Preview');
  }

  /** A screen shows the first lines of a long list, and says how many there are. */
  private shown(worked: { table: Table; asOf: string; chart: Definition['chart']; days: { from: string; to: string } | null }, name: string) {
    const { table, asOf, chart, days } = worked;
    return { name, asOf, chart, days, columns: table.columns, rows: table.rows.slice(0, LIMITS.screen), total: table.total, lines: table.rows.length };
  }

  async file(user: RequestUser, id: string, format: Format) {
    const { setup } = await this.open(user);
    assertFeature(setup, 'export');
    const row = await this.find(user, id);
    const { table, file } = await this.slot(LIMITS.waitMs, async () => {
      const { table, asOf } = await this.work(user, readDefinition(row.definition));
      return { table, file: await reportFile(format, row.name, asOf, table) };
    });
    await this.audit.logTenant(user, { action: AuditAction.EXPORT, entityType: 'crm_report', entityId: row.id, metadata: { format, rows: table.rows.length } });
    return file;
  }

  private assertDataset(setup: CrmSetup, dataset: Dataset): void {
    if (dataset === 'deals') assertFeature(setup, 'deals');
  }

  /**
   * Working out a report and making its file happen a few at a time, so that they never crowd out the rest of the
   * program. The others wait their turn, and are refused only after waiting.
   */
  async slot<T>(waitMs: number, job: () => Promise<T>): Promise<T> {
    if (this.running < LIMITS.atOnce) this.running += 1;
    else {
      await new Promise<void>((resolve, reject) => {
        const go = () => {
          clearTimeout(timer);
          resolve();
        };
        const timer = setTimeout(() => {
          this.waiting.splice(this.waiting.indexOf(go), 1);
          reject(new HttpException('Other reports are being worked out. Try again in a moment.', 429));
        }, waitMs);
        this.waiting.push(go);
      });
    }
    try {
      return await job();
    } finally {
      // The place goes straight to the next in line.
      const next = this.waiting.shift();
      if (next) next();
      else this.running -= 1;
    }
  }

  /** The table of one definition, over exactly what this person may see. */
  async work(user: RequestUser, definition: Definition) {
    const { scope, setup, hidden } = await this.open(user);
    this.assertDataset(setup, definition.dataset);
    const fields = reportFields(setup, definition.dataset, hidden);
    // Refused before anything is read.
    usable(definition, fields, hidden);
    const timeZone = (await companyTimeZone(this.prisma, scope.companyId)) ?? DEFAULT_TIME_ZONE;
    const asOf = toDateOnly(calendarDateIn(new Date(), timeZone)).toISOString().slice(0, 10);
    const days = daysOf(definition.period.range, asOf);
    const records = definition.dataset === 'leads' ? await this.leadRecords(scope, setup, hidden, definition, days, timeZone) : await this.dealRecords(scope, setup, definition, days, timeZone);
    return { table: tabulate(definition, records, fields, hidden, asOf), asOf, chart: definition.chart, days };
  }

  /** The chosen days, as the database can narrow them: instants of whole days for a time, dates for a date. */
  private instants(days: { from: string; to: string }, timeZone: string) {
    return { gte: startOfDayIn(days.from, timeZone), lt: startOfDayIn(new Date(Date.parse(days.to) + DAY).toISOString().slice(0, 10), timeZone) };
  }

  private async leadRecords(scope: Parameters<typeof visibleLeads>[0], setup: CrmSetup, hidden: ReadonlySet<string>, definition: Definition, days: { from: string; to: string } | null, timeZone: string): Promise<ReportRecord[]> {
    const column = { added: 'createdAt', converted: 'convertedAt', follow_up: 'nextFollowUpAt', needed_by: 'neededBy' }[definition.period.field];
    const narrowed: Prisma.CrmLeadWhereInput = days && column ? { [column]: column === 'neededBy' ? { gte: new Date(days.from), lte: new Date(days.to) } : this.instants(days, timeZone) } : {};
    const rows = await timed(this.prisma, LIMITS.timeoutMs, (tx) => tx.crmLead.findMany({ where: { AND: [visibleLeads(scope), narrowed] }, include: LEAD_ROW, orderBy: [{ createdAt: 'desc' }, { id: 'desc' }], take: LIMITS.records + 1 }));
    if (rows.length > LIMITS.records) throw new BadRequestException(TOO_MANY);
    const refs = await refNames(this.prisma, setup, scope.companyId, rows.map((row) => leadJson(row, hidden).answers));
    return rows.map((row) => leadRecord(setup, row, hidden, refs, timeZone));
  }

  private async dealRecords(scope: Parameters<typeof visibleDeals>[0], setup: CrmSetup, definition: Definition, days: { from: string; to: string } | null, timeZone: string): Promise<ReportRecord[]> {
    const column = { added: 'createdAt', closed: 'closedAt', expected: 'expectedOn' }[definition.period.field];
    const narrowed: Prisma.CrmDealWhereInput = days && column ? { [column]: column === 'expectedOn' ? { gte: new Date(days.from), lte: new Date(days.to) } : this.instants(days, timeZone) } : {};
    const rows = await timed(this.prisma, LIMITS.timeoutMs, (tx) =>
      tx.crmDeal.findMany({
        where: { AND: [visibleDeals(scope), narrowed] },
        include: { owner: { select: { name: true, email: true } }, shop: { select: { shopName: true } }, contact: { select: { name: true, organisation: { select: { name: true } } } } },
        orderBy: [{ createdAt: 'desc' }, { id: 'desc' }],
        take: LIMITS.records + 1,
      }),
    );
    if (rows.length > LIMITS.records) throw new BadRequestException(TOO_MANY);
    return rows.map((row) => dealRecord(setup, row, timeZone));
  }
}
