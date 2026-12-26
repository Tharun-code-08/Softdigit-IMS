import { Injectable } from '@nestjs/common';
import { AuditAction } from '@prisma/client';
import { HrOffice } from '../../common/auth/hr-office.service';
import { contentOf, fileName, TYPES, type TableFile } from '../../common/spreadsheets/table-file';
import type { RequestUser } from '../../common/types/request-user';
import { businessDate } from '../../common/utils/business-date';
import { PrismaService } from '../../prisma/prisma.service';
import { AuditService } from '../audit/audit.service';
import { formatDay } from '../payroll/pay-lines';
import { clockTime } from './day-changes';
import type { Day } from './day-result';
import { companyName, listPeople, openForHr, personOf, reportDays, shopName } from './people';
import { withCopies } from './locked-days';
import { loadDays } from './person-days';
import type { PersonDto } from './attendance.dto';
import { htmlOf, tableOf, TITLES, type Lines } from './report-file';
import { daysOf, isSearched, totalsOf, type DayLine, type PersonLine, type Report } from './report-lines';
import type { ReportAboutDto, ReportDto, ReportFileDto } from './reports.dto';

/** People whose days are in memory at the same time. */
const AT_ONCE = 60;

type Answer<T> = { data: T[]; meta: ReportAboutDto };
type Read<T> = Answer<T> & { from: Date; to: Date; shop: string | null; companyId: string; timeZone: string; now: Date };

/** Who was here, who came late and who was absent in a period, for everybody at once. */
@Injectable()
export class AttendanceReportsService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly audit: AuditService,
    private readonly hrOffice: HrOffice,
  ) {}

  async people(user: RequestUser, asked: ReportDto): Promise<Answer<PersonLine>> {
    const { data, meta } = await this.read(user, asked, personLine);
    return { data, meta };
  }

  async days(user: RequestUser, report: Exclude<Report, 'attendance'>, asked: ReportDto): Promise<Answer<DayLine>> {
    const { data, meta } = await this.read(user, asked, dayLines(report));
    return { data, meta };
  }

  /** The file is given only once it is written down who took what. */
  async file(user: RequestUser, report: Report, { format, search: typed, ...asked }: ReportFileDto): Promise<TableFile> {
    const search = typed?.trim() || null;
    const inFile = <T extends PersonDto>(lines: T[]) => lines.filter((line) => isSearched(line, search ?? ''));
    let read: Read<PersonLine> | Read<DayLine>;
    let lines: Lines;
    if (report === 'attendance') {
      const found = await this.read(user, asked, personLine);
      [read, lines] = [found, { report, lines: inFile(found.data) }];
    } else {
      const found = await this.read(user, asked, dayLines(report));
      [read, lines] = [found, { report, lines: inFile(found.data) }];
    }
    const { from, to, shop, companyId, timeZone, now } = read;
    const table = tableOf(lines, timeZone);
    const name = fileName(report, from, to, format);
    const content = await contentOf(table, format, TITLES[report], async () =>
      htmlOf(table, { company: await companyName(this.prisma, companyId), report, from: formatDay(from), to: formatDay(to), shop, search, made: clockTime(now, timeZone)! }));
    const people = new Set(lines.lines.map(({ employeeId }) => employeeId)).size;
    await this.audit.logRequired({
      companyId, userId: user.id, action: AuditAction.EXPORT_REPORT, entityType: 'ATTENDANCE',
      newValues: { report, format, from: formatDay(from), to: formatDay(to), ...(asked.shopId && { shopId: asked.shopId }), ...(search && { searched: true }), people },
    });
    return { name, type: TYPES[format], content };
  }

  private async read<T>(user: RequestUser, { from, to, shopId }: ReportDto, linesOf: (person: PersonDto, days: Day[]) => T[] | null): Promise<Read<T>> {
    const { companyId, now, timeZone } = await openForHr(this.prisma, this.hrOffice, user);
    const [first, last] = reportDays({ from, to }, businessDate(now, timeZone));
    const shop = await shopName(this.prisma, companyId, shopId);
    const listed = await listPeople(this.prisma, companyId, { from: first, to: last, shopId, shopDay: last });
    const data: T[] = [];
    let [people, notStarted] = [0, 0];
    for (let start = 0; start < listed.length; start += AT_ONCE) {
      const some = listed.slice(start, start + AT_ONCE);
      // Closed days as they were closed, as on every other page.
      const found = await withCopies(this.prisma, companyId, await loadDays(this.prisma, { companyId, employeeIds: some.map(({ id }) => id), from: first, to: last, now, timeZone }), first, last);
      for (const one of some) {
        // Somebody can be deleted since the people were read.
        const theirs = found.get(one.id);
        if (!theirs) continue;
        const lines = linesOf(personOf(one, theirs.person, last), theirs.days);
        if (!lines) { notStarted += 1; continue; }
        people += 1;
        data.push(...lines);
      }
    }
    return { data, meta: { to: formatDay(last), people, notStarted }, from: first, to: last, shop, companyId, timeZone, now };
  }
}

/** Null for somebody for whom attendance has not started. */
const personLine = (person: PersonDto, days: Day[]): PersonLine[] | null => {
  const totals = totalsOf(days);
  return totals && [{ ...person, ...totals }];
};
const dayLines = (report: Exclude<Report, 'attendance'>) => (person: PersonDto, days: Day[]): DayLine[] | null =>
  totalsOf(days) && daysOf(report, days).map((day) => ({ ...person, day }));
