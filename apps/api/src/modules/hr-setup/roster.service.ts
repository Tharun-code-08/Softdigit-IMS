import { ConflictException, Injectable, NotFoundException } from '@nestjs/common';
import { AuditAction, Prisma } from '@prisma/client';
import { HrOffice, hrRefusal, type HrRules } from '../../common/auth/hr-office.service';
import { lockPeople } from '../../common/auth/staff-phones';
import type { RequestUser } from '../../common/types/request-user';
import { buildMeta, clampTake } from '../../common/utils/pagination';
import { requireCompanyId } from '../../common/utils/shop-scope';
import { companyToday } from '../../common/utils/tenant-today';
import { PrismaService } from '../../prisma/prisma.service';
import { AuditService } from '../audit/audit.service';
import { recordHrChange, recordHrChanges, type HrChange } from '../employees/hr-history';
import { recountLeave } from '../hr-leave/leave-recount';
import { formatDay, parseDay } from '../payroll/pay-lines';
import { lockHrSetup } from './hr-setup-changes';
import { assertOpen, loadOpenDays, shareMonths } from './month-lock';
import { assertOpenDay, period, refused, taken } from './refusals';
import { rosterDays, shiftOn, shopOn, workingPeriod, type UsualLine } from './roster-day';
import { NO_SHOP, type ChangeRosterDaysDto, type GiveUsualShiftDto, type ListRosterDto, type RosterRowDto, type RosterSavedDto, type RosterUsualShiftDto } from './roster.dto';
import { loadRoster, workingDays } from './roster.loader';
import { versionOn } from './shift-times';

type Tx = Prisma.TransactionClient;
type Listed = { id: string; name: string; employeeCode: string; designation: string | null };
/** Somebody and the days a change is for: only those on which they work here. Without `last` there is no end. */
type Working = { id: string; first: Date; last: Date | null };
type Usual = { shiftId: string; shift: { name: string }; weeklyOffs: number[] };

const MAX_LISTED_DAYS = 31;
const MAX_CHANGED_DAYS = 62;
const WEEKDAYS = ['Sunday', 'Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday'];

/** Who works when: a usual shift from a day on, and the days that differ from it. */
@Injectable()
export class RosterService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly audit: AuditService,
    private readonly hrOffice: HrOffice,
  ) {}

  async list(user: RequestUser, query: ListRosterDto) {
    const companyId = requireCompanyId(user);
    const [from, to] = period(query, MAX_LISTED_DAYS);
    const take = clampTake(query.take);
    const { items, meta } = buildMeta(await this.page(companyId, query, from, to, take + 1), take);
    const [today, { people, holidays }] = await Promise.all([companyToday(this.prisma, companyId), loadRoster(this.prisma, companyId, items.map(({ id }) => id), from, to)]);

    const rows = items.flatMap(({ id: employeeId, name, employeeCode, designation }) => {
      const person = people.get(employeeId);
      if (!person) return []; // Deleted since the page was read.
      const usual = versionOn(person.usual, today);
      const shopId = shopOn(person, workingPeriod(person, from, to)?.last ?? to);
      return [{
        shopId,
        row: {
          employeeId, name, employeeCode, designation,
          usual: usual ? shownUsual(usual, today) : null,
          coming: person.usual.filter((line) => line.validFrom > today).map((line) => shownUsual(line, line.validFrom)),
          days: rosterDays(person, holidays, from, to),
        },
      }];
    });
    const shops = await this.prisma.shop.findMany({ where: { companyId, id: { in: [...new Set(rows.flatMap(({ shopId }) => shopId ?? []))] } }, select: { id: true, shopName: true } });
    const shopOf = new Map(shops.map(({ id, shopName }) => [id, { id, name: shopName }]));
    return { data: rows.map(({ shopId, row }): RosterRowDto => ({ ...row, shop: (shopId && shopOf.get(shopId)) || null })), meta };
  }

  async giveUsual(user: RequestUser, dto: GiveUsualShiftDto): Promise<RosterSavedDto> {
    const from = parseDay(dto.from);
    const weeklyOffs = [...dto.weeklyOffs].sort();
    return this.save(user, 'USUAL_SHIFT_SET', dto, async (tx, companyId, today, open) => {
      assertOpenDay('from', dto.from, today, open);
      assertReason(dto, today);
      const shift = await this.shiftToGive(tx, companyId, dto.shiftId);
      const { working, left } = await this.peopleOf(tx, companyId, dto.employeeIds, from, null);

      const given: Usual = { shiftId: shift.id, shift, weeklyOffs };
      const before = await this.usualUntil(tx, companyId, working.map(({ id }) => id), from);
      const startsThen = (id: string) => before.get(id)?.validFrom.getTime() === from.getTime();
      const changed = working.map(({ id }) => id).filter((id) => !startsThen(id) || usualChanges(before.get(id), given).length);
      // A second line for the same day replaces the first one.
      await tx.hrUsualShift.updateMany({ where: { companyId, employeeId: { in: changed.filter(startsThen) }, validFrom: from }, data: { shiftId: shift.id, weeklyOffs } });
      await tx.hrUsualShift.createMany({ data: changed.filter((id) => !startsThen(id)).map((employeeId) => ({ companyId, employeeId, validFrom: from, shiftId: shift.id, weeklyOffs })) });
      return {
        saved: { people: working.length, left },
        people: changed.map((employeeId) => ({ employeeId, changes: [...usualChanges(before.get(employeeId), given), { field: 'from', from: null, to: dto.from }] })),
      };
    });
  }

  /** Only a line that has not started: people have worked by the others. */
  async takeBack(user: RequestUser, id: string): Promise<{ ok: true }> {
    const { employeeId, changes } = await this.locked(user, async (tx, companyId, today) => {
      const line = await tx.hrUsualShift.findFirst({ where: { id, companyId }, include: { shift: { select: { name: true } } } });
      if (!line) throw new NotFoundException('This usual shift was not found. It may have been taken back already.');
      if (line.validFrom <= today) throw new ConflictException('This usual shift has started. Give another one from today or a later day instead.');
      await lockPeople(tx, companyId, [line.employeeId]);
      await tx.hrUsualShift.delete({ where: { id } });
      const instead = (await this.usualUntil(tx, companyId, [line.employeeId], line.validFrom)).get(line.employeeId);
      const changes = [...usualChanges(line, instead), { field: 'from', from: formatDay(line.validFrom), to: null }];
      await recordHrChange(tx, user, { action: 'USUAL_SHIFT_TAKEN_BACK', employeeId: line.employeeId, changes });
      await recountLeave(tx, { companyId, employeeIds: [line.employeeId], days: [{ from: line.validFrom, to: null }], by: user.id });
      return { employeeId: line.employeeId, changes };
    });
    await this.audit.logTenant(user, { action: AuditAction.DELETE, entityType: 'ROSTER', entityId: employeeId, newValues: { event: 'USUAL_SHIFT_TAKEN_BACK', changes } });
    return { ok: true };
  }

  async changeDays(user: RequestUser, dto: ChangeRosterDaysDto): Promise<RosterSavedDto> {
    const [from, to] = period(dto, MAX_CHANGED_DAYS);
    if (dto.change !== 'SHIFT' && dto.shiftId) throw refused('shiftId', 'Leave the shift empty for a day off or the usual shift.');
    return this.save(user, 'ROSTER_DAYS_CHANGED', dto, async (tx, companyId, today, open) => {
      assertOpenDay('from', dto.from, today, open);
      assertOpenDay('to', dto.to, today, open);
      assertReason(dto, today);
      const shift = dto.change === 'SHIFT' ? await this.shiftToGive(tx, companyId, dto.shiftId) : null;
      const { working, left } = await this.peopleOf(tx, companyId, dto.employeeIds, from, to);

      const changed = dto.change === 'USUAL' ? await this.removeDays(tx, companyId, working) : await this.setDays(tx, companyId, working, from, to, shift?.id ?? null);
      const become = dto.change === 'USUAL' ? 'Usual shift' : (shift?.name ?? 'Day off');
      return {
        saved: { people: working.length, left },
        people: working.filter(({ id }) => changed.has(id)).map(({ id, first, last }) => ({
          employeeId: id, changes: [{ field: 'days', from: null, to: inDays(first, last ?? to) }, { field: 'to', from: null, to: become }],
        })),
      };
    });
  }

  /** One page of the people who work here on at least one of the days, in the order of the list of employees. */
  private page(companyId: string, { search, shopId, cursor }: ListRosterDto, from: Date, to: Date, take: number): Promise<Listed[]> {
    const shop = shopId === undefined || shopId === NO_SHOP ? null : shopId;
    // The home shop on one of these days. A line holds until the next one; without any line the shop of the record counts.
    const ofShop = Prisma.sql`AND (
      EXISTS (
        SELECT 1 FROM hr_home_shops h
        WHERE h.employee_id = e.id AND h.shop_id IS NOT DISTINCT FROM ${shop}::uuid AND (h.valid_from IS NULL OR h.valid_from <= works.last)
          AND NOT EXISTS (SELECT 1 FROM hr_home_shops later WHERE later.employee_id = e.id AND later.valid_from > COALESCE(h.valid_from, '-infinity') AND later.valid_from <= works.first)
      )
      OR (e.shop_id IS NOT DISTINCT FROM ${shop}::uuid AND NOT EXISTS (SELECT 1 FROM hr_home_shops h WHERE h.employee_id = e.id))
    )`;
    // Not ILIKE, where _ and % stand for other letters.
    const matching = Prisma.sql`AND (${Prisma.join(
      ['name', 'employee_code', 'email', 'phone'].map((column) => Prisma.sql`strpos(lower(e.${Prisma.raw(column)}), lower(${search})) > 0`), ' OR ',
    )})`;
    return this.prisma.$queryRaw<Listed[]>`
      SELECT e.id, e.name, e.employee_code AS "employeeCode", e.designation
      FROM employees e ${workingDays(from, to)}
      WHERE e.company_id = ${companyId}::uuid
        ${shopId === undefined ? Prisma.empty : ofShop}
        ${search ? matching : Prisma.empty}
        ${cursor ? Prisma.sql`AND (e.name, e.id) > (SELECT c.name, c.id FROM employees c WHERE c.id = ${cursor}::uuid AND c.company_id = ${companyId}::uuid)` : Prisma.empty}
      ORDER BY e.name, e.id LIMIT ${take}`;
  }

  /** A change to many people: all of it or nothing, with a line in the history for everybody it changed something for. */
  private async save(
    user: RequestUser, action: 'USUAL_SHIFT_SET' | 'ROSTER_DAYS_CHANGED', dto: GiveUsualShiftDto | ChangeRosterDaysDto,
    work: (tx: Tx, companyId: string, today: Date, open: Date) => Promise<{ saved: RosterSavedDto; people: { employeeId: string; changes: HrChange[] }[] }>,
  ): Promise<RosterSavedDto> {
    const reason = dto.reason || undefined;
    const office = await this.hrOffice.rulesFor(user);
    const { saved, people } = await this.locked(user, async (tx, companyId, today, open) => {
      if (parseDay(dto.from) <= today) await this.assertNotOwn(tx, office, companyId, dto.employeeIds);
      // Before the first of their days is written: only then it is certain who has leave.
      await lockPeople(tx, companyId, dto.employeeIds);
      const done = await work(tx, companyId, today, open);
      const days = { from: parseDay(dto.from), to: 'to' in dto ? parseDay(dto.to) : null };
      await assertOpen(tx, companyId, done.people.map(({ employeeId }) => employeeId), [days]);
      await recordHrChanges(tx, user, { action, reason, people: done.people });
      await recountLeave(tx, { companyId, employeeIds: done.people.map(({ employeeId }) => employeeId), days: [days], by: user.id });
      return done;
    });
    if (people.length) {
      const { reason: _reason, employeeIds: _all, ...change } = dto;
      await this.audit.logTenant(user, { action: AuditAction.UPDATE, entityType: 'ROSTER', newValues: { event: action, ...change, employeeIds: people.map(({ employeeId }) => employeeId) }, reason });
    }
    return saved;
  }

  /** The days up to today decide what counts as absent, so nobody but the Owner plans them for themselves. */
  private async assertNotOwn(tx: Tx, office: HrRules, companyId: string, ids: string[]): Promise<void> {
    const people = await tx.employee.findMany({ where: { companyId, id: { in: ids } }, select: { id: true, userId: true } });
    if (people.some((person) => office.isOwn(person))) throw hrRefusal('OWN_RECORD', 'You can plan your own days only from tomorrow on. The days up to today are for the Owner.', 'employeeIds');
  }

  /** One change at a time, and none while a shift is archived: nobody may get a shift that is on its way into the archive. */
  private locked<T>(user: RequestUser, work: (tx: Tx, companyId: string, today: Date, open: Date) => Promise<T>): Promise<T> {
    const companyId = requireCompanyId(user);
    return this.prisma.$transaction(async (tx) => {
      await shareMonths(tx, companyId);
      await lockHrSetup(tx, companyId, 'shifts');
      const today = await companyToday(tx, companyId);
      return work(tx, companyId, today, (await loadOpenDays(tx, companyId, today)).open);
      // Waiting for another change to 200 people counts too.
    }, { timeout: 20_000 });
  }

  private async shiftToGive(tx: Tx, companyId: string, id: string | undefined): Promise<{ id: string; name: string }> {
    const shift = id ? await tx.shift.findFirst({ where: { id, companyId } }) : null;
    if (!shift) throw refused('shiftId', 'Choose a shift from the list.');
    if (shift.archived) throw taken('shiftId', `"${shift.name}" is in the archive. Choose another shift.`);
    return shift;
  }

  /** The people of a change with the days they work here, and by name those who work here on none of the days. */
  private async peopleOf(tx: Tx, companyId: string, ids: string[], from: Date, to: Date | null): Promise<{ working: Working[]; left: RosterSavedDto['left'] }> {
    const people = await tx.employee.findMany({
      where: { companyId, id: { in: ids } },
      orderBy: [{ name: 'asc' }, { id: 'asc' }],
      select: { id: true, name: true, joiningDate: true, exitDate: true, status: true, isActive: true },
    });
    if (people.length !== ids.length) throw refused('employeeIds', 'One of the people was not found. Choose the people again.');
    const withDays = people.map((person) => ({ person, days: workingPeriod(person, from, to) }));
    return {
      working: withDays.flatMap(({ person, days }) => (days ? [{ id: person.id, ...days }] : [])),
      left: withDays.flatMap(({ person, days }) => (days ? [] : [{ employeeId: person.id, name: person.name }])),
    };
  }

  /** The usual line of each person that holds on a day. */
  private async usualUntil(tx: Tx, companyId: string, employeeIds: string[], day: Date) {
    const lines = await tx.hrUsualShift.findMany({
      where: { companyId, employeeId: { in: employeeIds }, validFrom: { lte: day } },
      orderBy: { validFrom: 'asc' },
      include: { shift: { select: { name: true } } },
    });
    // The last one of a person stays.
    return new Map(lines.map((line) => [line.employeeId, line]));
  }

  /**
   * Gives these people a shift, or a day off, on their days. Only what differs from the day without it is kept; a roster
   * day that no longer differs goes. Answers for whom something changed.
   */
  private async setDays(tx: Tx, companyId: string, working: Working[], from: Date, to: Date, shiftId: string | null): Promise<Set<string>> {
    const { people, holidays } = await loadRoster(tx, companyId, working.map(({ id }) => id), from, to);
    const days = working.flatMap(({ id, first, last }) =>
      rosterDays({ ...people.get(id)!, days: [] }, holidays, first, last ?? to).map(({ date, kind, shift }) => ({ id, date, same: shiftId ? shift?.id === shiftId : kind === 'OFF' })));
    const rows = await tx.$queryRaw<{ id: string }[]>`
      WITH given AS (
        SELECT * FROM unnest(${days.map(({ id }) => id)}::uuid[], ${days.map(({ date }) => date)}::date[], ${days.map(({ same }) => same)}::boolean[]) AS g(id, date, same)
      ), removed AS (
        DELETE FROM hr_roster_days d USING given
        WHERE given.same AND d.employee_id = given.id AND d.date = given.date AND d.company_id = ${companyId}::uuid
        RETURNING d.employee_id
      ), saved AS (
        INSERT INTO hr_roster_days AS d (employee_id, date, company_id, shift_id)
        SELECT given.id, given.date, ${companyId}::uuid, ${shiftId}::uuid FROM given WHERE NOT given.same
        ON CONFLICT (employee_id, date) DO UPDATE SET shift_id = EXCLUDED.shift_id WHERE d.shift_id IS DISTINCT FROM EXCLUDED.shift_id
        RETURNING d.employee_id
      )
      SELECT employee_id AS id FROM removed UNION SELECT employee_id FROM saved`;
    return new Set(rows.map(({ id }) => id));
  }

  /** The usual shift counts again. Answers for whom there was a day to remove. */
  private async removeDays(tx: Tx, companyId: string, working: Working[]): Promise<Set<string>> {
    const rows = await tx.$queryRaw<{ id: string }[]>`
      WITH removed AS (
        DELETE FROM hr_roster_days d USING ${inSql(working)}
        WHERE d.employee_id = p.id AND d.company_id = ${companyId}::uuid AND d.date BETWEEN p.first AND p.last
        RETURNING d.employee_id
      )
      SELECT DISTINCT employee_id AS id FROM removed`;
    return new Set(rows.map(({ id }) => id));
  }
}

/** The people with their days as rows "p" of a query, however many they are. */
const inSql = (working: Working[]) => Prisma.sql`
  unnest(${working.map(({ id }) => id)}::uuid[], ${working.map(({ first }) => formatDay(first))}::date[], ${working.map(({ last }) => last && formatDay(last))}::date[]) AS p(id, first, last)`;

const shownUsual = ({ id, validFrom, shift, weeklyOffs }: UsualLine, day: Date): RosterUsualShiftDto => ({ id, from: formatDay(validFrom), shift: shiftOn(shift, day), weeklyOffs });

/** What differs between two usual shifts. The shift is compared by id: an archived one can have the same name. */
function usualChanges(before: Usual | undefined, after: Usual | undefined): HrChange[] {
  const offs = (usual: Usual | undefined) => (usual ? usual.weeklyOffs.map((day) => WEEKDAYS[day]).join(', ') || 'none' : null);
  return [
    ...(before?.shiftId === after?.shiftId ? [] : [{ field: 'shift', from: before?.shift.name ?? null, to: after?.shift.name ?? null }]),
    ...(offs(before) === offs(after) ? [] : [{ field: 'weeklyOffs', from: offs(before), to: offs(after) }]),
  ];
}

const inDays = (first: Date, last: Date) => (first.getTime() === last.getTime() ? formatDay(first) : `${formatDay(first)} to ${formatDay(last)}`);

/** What a past day was can count for attendance and pay already, so somebody must be able to read why it changed. */
function assertReason({ from, reason }: { from: string; reason?: string }, today: Date) {
  if (!reason && from < formatDay(today)) throw refused('reason', 'Say why: a day in the past changes.');
}
