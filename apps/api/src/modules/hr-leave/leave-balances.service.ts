import { Injectable } from '@nestjs/common';
import { AuditAction, Prisma } from '@prisma/client';
import { isOwnRecord } from '../../common/auth/hr-office.service';
import { TenantContext } from '../../common/tenant/tenant-context';
import type { RequestUser } from '../../common/types/request-user';
import { buildMeta } from '../../common/utils/pagination';
import { requireCompanyId } from '../../common/utils/shop-scope';
import { PrismaService } from '../../prisma/prisma.service';
import { AuditService } from '../audit/audit.service';
import { recordHrChange } from '../employees/hr-history';
import { noEmployee } from '../hr-job/job-refusals';
import { NO_LONGER_HERE } from '../hr-settings/rule-values';
import { about, BEHIND_AN_IMPORT } from '../hr-setup/hr-setup-changes';
import { assertOpen } from '../hr-setup/month-lock';
import { inWords, refused } from '../hr-setup/refusals';
import { NO_SHOP } from '../hr-setup/roster.dto';
import { workingDays } from '../hr-setup/roster.loader';
import { formatDay, parseDay } from '../payroll/pay-lines';
import { asOfDay, giveByOf, mostToTake } from './balance';
import { isFor, type LeavePerson } from './credits';
import type { BalanceRowDto, LeaveDaysDto, ListBalancesDto, PersonLeaveDto } from './leave-balances.dto';
import { writeDueCredits } from './due-credits';
import { payWhatFits } from './leave-recount';
import { notStarted, ownRecord, sentBefore, tooManyTaken, typeNotPossible } from './leave-refusals';
import { hasBalance, type LeaveStart, type TypeFacts } from './leave-rules';
import { balanceRow, personYear, yearsOf } from './leave-view';
import { leaveYearOf } from './leave-year';
import { leaveFactsOf, loadLeavePeople, lockLeave, readLeaveFacts, type LeaveFacts } from './leave.loader';

type Tx = Prisma.TransactionClient;
const PAGE = 50;

/** A line by hand, as it is stored. */
type HandLine = { key: string; typeId: string; days: number; day: Date; giveBy: Date | null; reason: string };
const contentOf = ({ typeId, days, day, giveBy, reason }: Omit<HandLine, 'key'>) => JSON.stringify([typeId, days, day, giveBy, reason]);

/** What everybody has left, with each line behind it, and the lines that HR adds by hand. */
@Injectable()
export class LeaveBalancesService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly audit: AuditService,
  ) {}

  async list(user: RequestUser, { take = PAGE, ...query }: ListBalancesDto) {
    const companyId = requireCompanyId(user);
    const facts = await leaveFactsOf(this.prisma, companyId);
    const { items, meta } = buildMeta(await this.page(companyId, query, facts.today, take + 1), take);
    const people = new Map((await loadLeavePeople(this.prisma, companyId, items.map(({ id }) => id))).map((person) => [person.id, person]));
    const shopOf = await this.shopsOf(companyId, [...people.values()]);
    // Somebody can be deleted since the page was read.
    const data = items.flatMap(({ id }): BalanceRowDto[] => {
      const person = people.get(id);
      return person ? [balanceRow(person, shopOf(person), facts)] : [];
    });
    return { data, meta };
  }

  async ofPerson(user: RequestUser, employeeId: string, asked?: number): Promise<PersonLeaveDto> {
    const companyId = requireCompanyId(user);
    const facts = await leaveFactsOf(this.prisma, companyId);
    const [person] = await loadLeavePeople(this.prisma, companyId, [employeeId]);
    if (!person) throw noEmployee();
    const wanted = asked ?? leaveYearOf(asOfDay(person, facts.start, facts.today), facts.start.yearStart).year;
    const year = yearsOf(person, facts).find((one) => one.year === wanted);
    if (!year) throw refused('year', 'Choose a year from the list.');
    const [shopOf, nameOf] = await Promise.all([this.shopsOf(companyId, [person]), this.namesOf(person)]);
    return {
      ...balanceRow(person, shopOf(person), facts),
      ...personYear(person, year, facts, nameOf),
      canChange: !isOwnRecord(user, person) && !user.apiKeyId && !user.supportSessionId,
    };
  }

  /** Adds days or takes them away, with a reason. The same key again changes nothing, and gets the same answer. */
  async addDays(user: RequestUser, employeeId: string, { day: sentDay, giveBy: sentGiveBy, ...sent }: LeaveDaysDto): Promise<PersonLeaveDto> {
    const companyId = requireCompanyId(user);
    const day = parseDay(sentDay);
    const { start, added } = await this.prisma.$transaction(async (tx) => {
      await lockLeave(tx, companyId, [employeeId]);
      const facts = await readLeaveFacts(tx, companyId);
      const { types, start, today } = facts;
      const [person] = await loadLeavePeople(tx, companyId, [employeeId]);
      if (!person) throw noEmployee();
      if (isOwnRecord(user, person)) throw ownRecord();

      const type = types.find(({ id }) => id === sent.typeId);
      const isOwed = type?.kind === 'DAY_OFF_OWED' && sent.days > 0;
      const line: HandLine = { ...sent, day, giveBy: sentGiveBy ? parseDay(sentGiveBy) : isOwed ? giveByOf(day) : null };
      const before = person.lines.find(({ key }) => key === line.key);
      if (before) {
        if (contentOf({ ...before, reason: before.reason! }) !== contentOf(line)) throw sentBefore();
        return { start, added: false };
      }
      if (today < start.from) throw notStarted(start.from);
      assertDay(day, facts);
      await assertOpen(tx, companyId, [employeeId], [{ from: day, to: day }]);
      if (!type || type.archived || !hasBalance(type.kind) || !isFor(person, type, day)) throw typeNotPossible();
      if (sentGiveBy && !(isOwed && line.giveBy! >= day)) throw refused('giveBy', 'Only an added day off that is owed has such a day, on that day or later.');
      const now = new Date();
      if (line.days < 0) {
        assertEnough(person, type, start, line);
        // The days it takes can be due and not written yet. From now on nothing takes them back.
        await writeDueCredits(tx, companyId, { ...facts, types: [type], people: [person] }, now);
      }
      await this.write(tx, user, { companyId, employeeId, name: type.name, line, now });
      if (line.days > 0) await payWhatFits(tx, { companyId, employeeIds: [employeeId], by: user.id });
      return { start, added: true };
    }, BEHIND_AN_IMPORT);
    // Without the days and the reason: those are in the HR history only.
    if (added) await this.audit.logTenant(user, { action: AuditAction.CREATE, entityType: 'HR_LEAVE_DAYS', entityId: employeeId, newValues: { event: 'LEAVE_DAYS_ADJUSTED' } });
    return this.ofPerson(user, employeeId, leaveYearOf(day, start.yearStart).year);
  }

  private async write(tx: Tx, user: RequestUser, { companyId, employeeId, name, line, now }: { companyId: string; employeeId: string; name: string; line: HandLine; now: Date }) {
    await tx.hrLeaveLine.create({ data: { ...line, companyId, employeeId, kind: 'ADJUSTED', enteredById: user.id, enteredAt: now } });
    const { days, day, giveBy, reason } = line;
    const changes = [
      about('leaveType', name), { field: 'leaveDays', from: null, to: days > 0 ? `+${days}` : String(days) }, { field: 'day', from: null, to: formatDay(day) },
      ...(giveBy ? [{ field: 'giveBy', from: null, to: formatDay(giveBy) }] : []),
    ];
    await recordHrChange(tx, user, { action: 'LEAVE_DAYS_ADJUSTED', employeeId, changes, reason });
  }

  /** The people who work here today or later, by name. */
  private page(companyId: string, { shopId, search, cursor }: Omit<ListBalancesDto, 'take'>, today: Date, take: number): Promise<{ id: string }[]> {
    const shop = shopId === NO_SHOP ? null : shopId;
    // Not ILIKE, where _ and % stand for other letters.
    const matching = Prisma.sql`AND (strpos(lower(e.name), lower(${search})) > 0 OR strpos(lower(e.employee_code), lower(${search})) > 0)`;
    return this.prisma.$queryRaw<{ id: string }[]>`
      SELECT e.id FROM employees e ${workingDays(today, null)}
      WHERE e.company_id = ${companyId}::uuid
        ${shopId === undefined ? Prisma.empty : Prisma.sql`AND e.shop_id IS NOT DISTINCT FROM ${shop}::uuid`}
        ${search ? matching : Prisma.empty}
        ${cursor ? Prisma.sql`AND (e.name, e.id) > (SELECT c.name, c.id FROM employees c WHERE c.id = ${cursor}::uuid AND c.company_id = ${companyId}::uuid)` : Prisma.empty}
      ORDER BY e.name, e.id LIMIT ${take}`;
  }

  private async shopsOf(companyId: string, people: { shopId: string | null }[]): Promise<(person: { shopId: string | null }) => BalanceRowDto['shop']> {
    const ids = [...new Set(people.flatMap(({ shopId }) => shopId ?? []))];
    const shops = await this.prisma.shop.findMany({ where: { companyId, id: { in: ids } }, select: { id: true, shopName: true } });
    const byId = new Map(shops.map(({ id, shopName }) => [id, { id, name: shopName }]));
    return ({ shopId }) => (shopId && byId.get(shopId)) || null;
  }

  /** Also of people whose login here ended. The ids come from this company's own lines. */
  private async namesOf({ lines }: LeavePerson): Promise<(id: string) => string> {
    const ids = [...new Set(lines.flatMap(({ enteredById }) => enteredById ?? []))];
    const users = ids.length ? await TenantContext.runWithSystemAccess(() => this.prisma.user.findMany({ where: { id: { in: ids } }, select: { id: true, name: true } })) : [];
    const byId = new Map(users.map(({ id, name }) => [id, name]));
    return (id) => byId.get(id) ?? NO_LONGER_HERE;
  }
}

function assertDay(day: Date, { start: { from }, today, open }: LeaveFacts) {
  const first = open < from ? from : open;
  if (day < first || day > today) throw refused('day', `Choose a day from ${inWords(first)} to ${inWords(today)}.`);
}

function assertEnough(person: LeavePerson, type: TypeFacts, start: LeaveStart, { day, days }: HandLine) {
  const most = mostToTake(person, type, start, day);
  if (-days > most) throw tooManyTaken(most);
}
