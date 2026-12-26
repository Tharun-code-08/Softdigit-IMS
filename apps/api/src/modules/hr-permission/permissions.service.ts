import { Injectable } from '@nestjs/common';
import { AuditAction, type Prisma } from '@prisma/client';
import { randomUUID } from 'node:crypto';
import { HrRules, isOwnRecord } from '../../common/auth/hr-office.service';
import type { RequestUser } from '../../common/types/request-user';
import { buildMeta } from '../../common/utils/pagination';
import { requireCompanyId } from '../../common/utils/shop-scope';
import { companyTimeZone, companyToday } from '../../common/utils/tenant-today';
import { PrismaService } from '../../prisma/prisma.service';
import { loadPeople } from '../attendance/attendance.loader';
import { listPeople, personOf } from '../attendance/people';
import { AuditService } from '../audit/audit.service';
import { recordHrChange, type PermissionAction } from '../employees/hr-history';
import { noSuchPerson, ownDaysUntilToday, sentBefore } from '../hr-leave/leave-refusals';
import { lockLeave } from '../hr-leave/leave.loader';
import { isLeftToOwner } from '../hr-leave/request-decider';
import { loadRequestPeople, type RequestPeople } from '../hr-leave/request-people';
import { loginNames, loginsIn, OLDEST_FIRST, stepViews } from '../hr-leave/request-steps';
import { cancelRequest, lockRequest, waitsFor } from '../hr-leave/request-store';
import { ruleOn } from '../hr-settings/company-rules';
import { loadCompanyRules } from '../hr-settings/company-rules.loader';
import { assertUnchanged } from '../hr-setup/changed-meanwhile';
import { PATIENT } from '../hr-setup/hr-setup-changes';
import { assertOpen, loadOpenDays } from '../hr-setup/month-lock';
import { assertOpenDay } from '../hr-setup/refusals';
import { formatDay, parseDay } from '../payroll/pay-lines';
import { groupBy } from '../payroll/run-staff';
import { askOf, leaveFactsIfAny } from './my-permission.service';
import { planAsk, saveAsk } from './permission-asked';
import type { CancelPermissionDto, ChangePermissionDto, ListPermissionDto, PermissionDetailDto, PermissionRowDto, PermissionSavedDto, RecordPermissionDto } from './permission.dto';
import { countOf, planPermission, type PermissionCount } from './permission-plan';
import { noSuchPermission, PERMISSION_ABOUT_THEM, permissionIsCancelled, permissionStays, permissionStillWaits, permissionWasRejected } from './permission-refusals';
import { permissionCounts } from './permission-view';
import { asPermissionStep, payAgain, permissionChanges, storedOf, type PermissionBefore } from './permission-writes';
import { loadOpenPermissions, monthAround, clockTimesOf } from './permission.loader';

type Tx = Prisma.TransactionClient;
const PAGE = 60;
const NOT_APPROVED = { WAITING: permissionStillWaits, REJECTED: permissionWasRejected, CANCELLED: permissionIsCancelled } as const;
const PERSON = { select: { id: true, name: true, employeeCode: true, designation: true, userId: true } } as const;
const WITH_PERMISSION = { permission: true, employee: PERSON } satisfies Prisma.HrRequestInclude;
type Row = Prisma.HrRequestGetPayload<{ include: typeof WITH_PERMISSION }>;

/** Permission that HR sees, records, sends for somebody and changes. */
@Injectable()
export class PermissionsService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly audit: AuditService,
  ) {}

  /** A month: everybody who works here on some of it, with what they used and asked for. */
  async list(user: RequestUser, { month, shopId, cursor, take = PAGE }: ListPermissionDto) {
    const companyId = requireCompanyId(user);
    const [first, last] = monthAround(month ? parseDay(`${month}-01`) : await companyToday(this.prisma, companyId));
    const { items, meta } = buildMeta(await listPeople(this.prisma, companyId, { from: first, to: last, shopId, shopDay: last, cursor, take: take + 1 }), take);
    const ids = items.map(({ id }) => id);
    const [facts, settings, rows] = await Promise.all([
      loadPeople(this.prisma, companyId, ids, last, last), loadCompanyRules(this.prisma, companyId),
      this.prisma.hrRequest.findMany({ where: { companyId, kind: 'PERMISSION', employeeId: { in: ids }, permission: { date: { gte: first, lte: last } } }, include: WITH_PERMISSION }),
    ]);
    const [counts, people] = await Promise.all([permissionCounts(this.prisma, companyId, rows), rows.length ? loadRequestPeople(this.prisma, companyId, [...new Set(rows.map(({ employeeId }) => employeeId))]) : null]);
    const { perMonth } = ruleOn(settings, 'PERMISSION_LIMITS', last);
    const rowsOf = groupBy(rows, ({ employeeId }) => employeeId);
    const data = items.flatMap((one): PermissionRowDto[] => {
      const theirs = facts.get(one.id);
      if (!theirs) return [];
      const requests = (rowsOf.get(one.id) ?? []).sort((a, b) => a.permission!.date.getTime() - b.permission!.date.getTime() || a.permission!.fromMinute - b.permission!.fromMinute);
      const used = requests.filter(({ status }) => status === 'APPROVED').length;
      return [{ ...personOf(one, theirs, last), used, left: Math.max(0, perMonth - used), requests: requests.map((row) => viewOf(row, counts.get(row.id)!, people!)) }];
    });
    return { data, meta };
  }

  async one(user: RequestUser, id: string): Promise<PermissionDetailDto> {
    const companyId = requireCompanyId(user);
    const row = await this.prisma.hrRequest.findFirst({ where: { id, companyId, kind: 'PERMISSION' }, include: { ...WITH_PERMISSION, steps: { orderBy: OLDEST_FIRST } } });
    if (!row?.permission) throw noSuchPermission();
    const { employeeId, employee, permission: { date }, steps, status } = row;
    const today = await companyToday(this.prisma, companyId);
    const [{ open }, facts, counts, people, nameOf] = await Promise.all([
      loadOpenDays(this.prisma, companyId, today), loadPeople(this.prisma, companyId, [employeeId], date, date), permissionCounts(this.prisma, companyId, [row]), loadRequestPeople(this.prisma, companyId, [employeeId]), loginNames(this.prisma, loginsIn(steps)),
    ]);
    const theirs = facts.get(employeeId);
    if (!theirs) throw noSuchPermission();
    const mayChange = !user.apiKeyId && !user.supportSessionId && (!isOwnRecord(user, employee) || date > today);
    return {
      ...viewOf(row, counts.get(id)!, people), person: personOf(employee, theirs, date), reason: row.reason, version: row.version, canChange: status === 'APPROVED' && mayChange && date >= open,
      onlyOwner: status === 'WAITING' && isLeftToOwner(new HrRules(user, true), employee, people.personOf(employeeId).worksForHr), firstOpenDay: formatDay(open), steps: stepViews<PermissionBefore>(row, steps, nameOf),
    };
  }

  /** At once, or to whoever decides about the person. Above the limits half a day of leave can stand for it here too. */
  async record(user: RequestUser, { employeeId, key = randomUUID(), reason = '', as, preview = false, ...body }: RecordPermissionDto): Promise<PermissionSavedDto> {
    const companyId = requireCompanyId(user);
    const isFiled = as === 'FILED';
    const work = async (db: Tx): Promise<PermissionSavedDto & { isNew: boolean }> => {
      const known = await db.hrRequest.findFirst({ where: { companyId, employeeId, key }, include: { permission: true, leave: true } });
      if (known) return this.again(db, companyId, known, askOf(body).times, reason);
      const [today, settings, people, employee, timeZone] = [
        await companyToday(db, companyId), await loadCompanyRules(db, companyId), await loadRequestPeople(db, companyId, [employeeId]), await db.employee.findFirst({ where: { id: employeeId, companyId }, ...PERSON }), await companyTimeZone(db, companyId),
      ];
      if (!employee) throw noSuchPerson();
      assertOpenDay('date', body.date, today, (await loadOpenDays(db, companyId, today)).open);
      await assertOpen(db, companyId, [employeeId], [dayOf(body.date)]);
      const about = { companyId, employeeId, timeZone, today, settings, people, facts: await leaveFactsIfAny(db, companyId, today), filedBy: isFiled ? user.id : null, isOwn: isOwnRecord(user, employee), words: PERMISSION_ABOUT_THEM };
      const asked = await planAsk(db, about, askOf(preview ? { ...body, over: undefined } : body), { isAsked: isFiled });
      if (!asked.waits && isOwnRecord(user, employee) && asked.planned.times.date <= today) throw ownDaysUntilToday();
      const now = new Date();
      if (!preview) await saveAsk(db, user, about, asked, { now, askedAt: now, key, reason, filedBy: isFiled ? user : null });
      return { id: preview ? null : asked.requestId, count: asked.count, isNew: !preview };
    };
    const { isNew, ...saved } = preview ? await work(this.prisma) : await this.prisma.$transaction(async (tx) => { await lockLeave(tx, companyId, [employeeId]); return work(tx); }, PATIENT);
    if (isNew) await this.log(user, AuditAction.CREATE, isFiled ? 'PERMISSION_FILED' : 'PERMISSION_RECORDED', saved.id!);
    return saved;
  }

  /** Another day or other times of an approved one. */
  async change(user: RequestUser, id: string, { version, reason = '', preview = false, ...body }: ChangePermissionDto): Promise<PermissionCount> {
    const { times } = askOf(body);
    const count = await this.alter(user, id, version, preview, async (tx, { companyId, employee, permission, today, open, now }) => {
      assertOpenDay('date', body.date, today, open);
      await assertOpen(tx, companyId, [employee.id], [dayOf(body.date)]);
      if (isOwnRecord(user, employee) && times.date <= today) throw ownDaysUntilToday();
      const { date, longestMinutes, perMonth } = permission;
      const staysInMonth = monthAround(date)[0].getTime() === monthAround(times.date)[0].getTime();
      const planned = await planPermission(tx, { companyId, employeeId: employee.id, timeZone: await companyTimeZone(tx, companyId) }, { times, limits: { longestMinutes, perMonth }, requestId: id, sentBefore: null, staysInMonth }, PERMISSION_ABOUT_THEM);
      const [before, after] = [asPermissionStep(permission, permission), asPermissionStep(times, planned)];
      if (preview || JSON.stringify(before) === JSON.stringify(after)) return countOf(planned);
      await tx.hrPermissionRequest.update({ where: { requestId: id }, data: storedOf(planned) });
      await tx.hrRequest.update({ where: { id }, data: { version: { increment: 1 }, changedById: user.id, changedAt: now } });
      await tx.hrRequestStep.create({ data: { companyId, requestId: id, kind: 'CHANGED', at: now, byId: user.id, comment: reason, before } });
      await recordHrChange(tx, user, { action: 'PERMISSION_CHANGED', employeeId: employee.id, reason, changes: permissionChanges(before, after) });
      // The month it left has one more again.
      if (!staysInMonth) await payAgain(tx, user, companyId, employee.id, date, { today, now, isOwn: isOwnRecord(user, employee) });
      return countOf(planned);
    });
    if (!preview) await this.log(user, AuditAction.UPDATE, 'PERMISSION_CHANGED', id);
    return count;
  }

  async cancel(user: RequestUser, id: string, { version, reason }: CancelPermissionDto): Promise<{ ok: true }> {
    await this.alter(user, id, version, false, async (tx, { companyId, employee, permission, today, now }) => {
      const before = asPermissionStep(permission, permission);
      await cancelRequest(tx, { id, companyId }, { kind: 'CANCELLED_BY', by: user.id, comment: reason, now, before });
      await recordHrChange(tx, user, { action: 'PERMISSION_CANCELLED', employeeId: employee.id, reason, changes: permissionChanges(null, before) });
      await payAgain(tx, user, companyId, employee.id, permission.date, { today, now, isOwn: isOwnRecord(user, employee) });
    });
    await this.log(user, AuditAction.UPDATE, 'PERMISSION_CANCELLED', id);
    return { ok: true };
  }

  /** One that is approved and whose day can still change, read again behind the locks. A preview writes nothing, so nobody has to wait for it. */
  private async alter<T>(user: RequestUser, id: string, version: number | undefined, isPreview: boolean, work: (tx: Tx, found: { companyId: string; employee: Row['employee']; permission: NonNullable<Row['permission']>; today: Date; open: Date; now: Date }) => Promise<T>): Promise<T> {
    const companyId = requireCompanyId(user);
    const found = await this.prisma.hrRequest.findFirst({ where: { id, companyId, kind: 'PERMISSION' }, select: { employeeId: true } });
    if (!found) throw noSuchPermission();
    return this.prisma.$transaction(async (tx) => {
      if (!isPreview) {
        await lockLeave(tx, companyId, [found.employeeId]);
        await lockRequest(tx, companyId, id);
      }
      const row = await tx.hrRequest.findUniqueOrThrow({ where: { id }, include: WITH_PERMISSION });
      if (row.status !== 'APPROVED') throw NOT_APPROVED[row.status]();
      await assertUnchanged(tx, version, { version: row.version, changedById: row.changedAt ? row.changedById : row.decidedById, changedAt: row.changedAt ?? row.askedAt });
      const [now, today, { permission, employee }] = [new Date(), await companyToday(tx, companyId), row];
      const { open } = await loadOpenDays(tx, companyId, today);
      if (permission!.date < open) throw permissionStays(open);
      await assertOpen(tx, companyId, [employee.id], [{ from: permission!.date, to: permission!.date }]);
      if (isOwnRecord(user, employee) && permission!.date <= today) throw ownDaysUntilToday();
      return work(tx, { companyId, employee, permission: permission!, today, open, now });
    }, PATIENT);
  }

  /** The same key once more: the answer of the first time. */
  private async again(db: Tx, companyId: string, known: Prisma.HrRequestGetPayload<{ include: { permission: true; leave: true } }>, times: ReturnType<typeof askOf>['times'], reason: string): Promise<PermissionSavedDto & { isNew: false }> {
    const { permission, leave } = known;
    const stored = permission ?? (leave && leave.askedFrom !== null && { date: leave.firstDay, fromMinute: leave.askedFrom, toMinute: leave.askedTo! });
    const isSame = stored && known.reason === reason && stored.date.getTime() === times.date.getTime() && stored.fromMinute === times.fromMinute && stored.toMinute === times.toMinute;
    if (!isSame) throw sentBefore();
    if (permission) return { id: known.id, count: (await permissionCounts(db, companyId, [known])).get(known.id)!, isNew: false };
    // It became half a day of leave: how much of it stands with the leave.
    const used = (await loadOpenPermissions(db, companyId, [known.employeeId], ...monthAround(times.date))).filter(({ status }) => status === 'APPROVED').length;
    const limits = ruleOn(await loadCompanyRules(db, companyId), 'PERMISSION_LIMITS', await companyToday(db, companyId));
    return { id: known.id, count: { ...limits, minutes: 0, used, usedAfter: used, over: null, decides: null }, isNew: false };
  }

  /** Never the times or the reason: those are in the HR history, which only HR reads. */
  private log(user: RequestUser, action: AuditAction, event: PermissionAction, id: string) {
    return this.audit.logTenant(user, { action, entityType: 'HR_PERMISSION_REQUEST', entityId: id, newValues: { event } });
  }
}

const dayOf = (date: string) => ({ from: parseDay(date), to: parseDay(date) });
const viewOf = ({ id, status, permission, waitingAs, approverId }: Pick<Row, 'id' | 'status' | 'permission' | 'waitingAs' | 'approverId'>, count: PermissionCount, people: RequestPeople) => {
  const waitingFor = waitingAs && people.viewOf(waitsFor({ waitingAs, approverId }));
  return { id, date: formatDay(permission!.date), ...clockTimesOf(permission!), status, count: { ...count, decides: waitingFor }, asLeave: null, waitingFor };
};
