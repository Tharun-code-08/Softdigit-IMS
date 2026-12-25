import { Injectable } from '@nestjs/common';
import type { Prisma } from '@prisma/client';
import { lockEmployee } from '../../common/auth/staff-phones';
import { TenantContext } from '../../common/tenant/tenant-context';
import type { RequestUser } from '../../common/types/request-user';
import { businessDate } from '../../common/utils/business-date';
import { FeatureFlagsService } from '../../common/workflow-engine/ops/feature-flags.service';
import { PrismaService } from '../../prisma/prisma.service';
import { loadCompanyRules } from '../hr-settings/company-rules.loader';
import { hrContact, possibleContacts, type HrContact } from '../hr-settings/hr-contact';
import { refused } from '../hr-setup/refusals';
import { formatDay, parseDay } from '../payroll/pay-lines';
import { alreadyAsked, alreadyDecided, requestKeyUsed, requestNotFound, tooFarBack } from './correction-refusals';
import { firstDayToAsk, myCorrectionOf, SHOWN_MONTHS, WITH_ANSWER, type RequestRow } from './correction-requests';
import { clockTime } from './day-changes';
import { MeService, type Headers, type Me } from './me.service';
import type { AskCorrectionDto, MyCorrectionDto } from './my-corrections.dto';
import { loadDays } from './person-days';
import { attendanceNotStarted, attendanceOff, notAnEmployee, notWorkingThen } from './punch-refusals';
import { typedInstants } from './typed-times';

type Tx = Prisma.TransactionClient;
/** Waiting for a check-in of the person, or for HR, counts too. */
const WAITS = { maxWait: 20_000, timeout: 20_000 };

/** What a person asks HR to correct on their own days. Asking alone leaves the day untouched: only the answer of HR can change it. */
@Injectable()
export class MyCorrectionsService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly flags: FeatureFlagsService,
    private readonly me: MeService,
  ) {}

  async list(user: RequestUser, headers: Headers): Promise<{ data: MyCorrectionDto[]; meta: { firstDay: string } }> {
    const me = await this.open(user, headers);
    const { companyId, employeeId, timeZone } = me;
    const now = new Date();
    const since = new Date(now);
    since.setUTCMonth(since.getUTCMonth() - SHOWN_MONTHS);
    const [settings, rows] = await Promise.all([
      loadCompanyRules(this.prisma, companyId),
      this.prisma.hrCorrectionRequest.findMany({
        where: { companyId, employeeId, askedAt: { gte: since } }, orderBy: [{ askedAt: 'desc' }, { id: 'desc' }], include: WITH_ANSWER,
      }),
    ]);
    return { data: await this.tell(me, rows), meta: { firstDay: formatDay(firstDayToAsk(settings, businessDate(now, timeZone))) } };
  }

  /** One request of a person at a time, so that one key gives one request and no day has two that wait. */
  async ask(user: RequestUser, headers: Headers, body: AskCorrectionDto): Promise<MyCorrectionDto> {
    if (body.checkIn === undefined && body.checkOut === undefined) throw refused('checkIn', 'Enter a check-in, a check-out or both.');
    const me = await this.open(user, headers);
    const { companyId, employeeId, userId, timeZone } = me;
    const row = await this.prisma.$transaction(async (tx) => {
      if ((await lockEmployee(tx, companyId, employeeId))?.userId !== userId) throw notAnEmployee();
      const known = await tx.hrCorrectionRequest.findUnique({ where: { employeeId_key: { employeeId, key: body.key } }, include: WITH_ANSWER });
      if (known && !isSame(known, body, timeZone)) throw requestKeyUsed();
      if (known) return known;

      const date = parseDay(body.date);
      const waiting = await tx.hrCorrectionRequest.findFirst({ where: { employeeId, date, status: 'WAITING' }, select: { id: true } });
      if (waiting) throw alreadyAsked(waiting.id);
      const askedAt = new Date();
      const times = await this.timesOf(tx, me, body, askedAt);
      return tx.hrCorrectionRequest.create({ data: { companyId, employeeId, date, key: body.key, reason: body.reason, askedAt, ...times }, include: WITH_ANSWER });
    }, WAITS);
    return (await this.tell(me, [row]))[0];
  }

  /** Only while nobody has decided. A second time gives the same answer: the first one can have been lost on its way. */
  async cancel(user: RequestUser, headers: Headers, id: string): Promise<MyCorrectionDto> {
    const me = await this.open(user, headers);
    const { companyId, employeeId, userId } = me;
    const row = await this.prisma.$transaction(async (tx) => {
      if ((await lockEmployee(tx, companyId, employeeId))?.userId !== userId) throw notAnEmployee();
      const found = await tx.hrCorrectionRequest.findFirst({ where: { id, companyId, employeeId }, include: WITH_ANSWER });
      if (!found) throw requestNotFound();
      const { status, decidedAt, decidedBy } = found;
      if (status === 'CANCELLED') return found;
      if (status !== 'WAITING') throw alreadyDecided({ status, by: decidedBy?.name ?? null, at: decidedAt!.toISOString() });
      return tx.hrCorrectionRequest.update({ where: { id }, data: { status: 'CANCELLED', decidedAt: new Date() }, include: WITH_ANSWER });
    }, WAITS);
    return (await this.tell(me, [row]))[0];
  }

  private async open(user: RequestUser, headers: Headers): Promise<Me> {
    const me = await this.me.get(user, headers);
    if (!(await this.flags.isEnabled(me.companyId, 'hr-attendance'))) throw attendanceOff();
    return me;
  }

  /** What the person asks as instants, beside what counts now. The rules are those for a time that HR types. */
  private async timesOf(tx: Tx, { companyId, employeeId, timeZone }: Me, { date, checkIn, checkOut }: AskCorrectionDto, now: Date) {
    const [today, asked] = [businessDate(now, timeZone), parseDay(date)];
    if (asked > today) throw refused('date', 'This day is still to come.');
    const firstDay = firstDayToAsk(await loadCompanyRules(tx, companyId), today);
    if (asked < firstDay) throw tooFarBack(firstDay);
    const theirs = (await loadDays(tx, { companyId, employeeIds: [employeeId], from: asked, to: asked, now, timeZone })).get(employeeId);
    if (!theirs) throw notAnEmployee();
    const [day] = theirs.days;
    if (day.kind === 'NOT_WORKING') throw notWorkingThen();
    if (day.state === 'NO_ATTENDANCE') throw attendanceNotStarted();
    const times = typedInstants(day, { checkIn, checkOut }, { now, timeZone });
    if (typeof times === 'string') throw refused(checkOut === undefined ? 'checkIn' : 'checkOut', times);
    return {
      checkIn: checkIn === undefined ? null : times.checkIn, checkOut: checkOut === undefined ? null : times.checkOut,
      recordedCheckIn: toDate(day.checkIn), recordedCheckOut: toDate(day.checkOut), recordedClosedAt: toDate(day.closedAt),
    };
  }

  private async tell(me: Me, rows: RequestRow[]): Promise<MyCorrectionDto[]> {
    if (!rows.length) return [];
    const [contacts, contact] = await Promise.all([possibleContacts(this.prisma, me.companyId), hrContact(this.prisma, me.companyId)]);
    const waitsFor = contact && (await this.isThemself(me, contact)) ? (contacts.find(({ role }) => role === 'OWNER') ?? null) : contact;
    return rows.map((row) => myCorrectionOf(row, contacts, waitsFor));
  }

  /** Whether the person stands for HR alone, so that the Owner decides for them. Their login for HR can be another one than that of the app. */
  private async isThemself({ companyId, employeeId, userId }: Me, contact: HrContact): Promise<boolean> {
    if (contact.userId === userId) return true;
    const ofContact = { companyId, userId: contact.userId, ownEmployeeId: employeeId };
    return (await TenantContext.runWithSystemAccess(() => this.prisma.companyMembership.count({ where: ofContact }))) > 0;
  }
}

const toDate = (iso: string | null) => (iso ? new Date(iso) : null);

/** By what the person typed: the clocks of the company show the stored times as they were typed. */
function isSame(row: RequestRow, { date, checkIn, checkOut, reason }: AskCorrectionDto, timeZone: string): boolean {
  const typed = (time: Date | null) => clockTime(time, timeZone)?.slice(-5);
  return formatDay(row.date) === date && typed(row.checkIn) === checkIn && typed(row.checkOut) === checkOut && row.reason === reason;
}
