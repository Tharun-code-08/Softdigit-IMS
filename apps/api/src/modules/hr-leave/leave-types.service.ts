import { Injectable } from '@nestjs/common';
import { AuditAction, type HrLeaveKind, type Prisma } from '@prisma/client';
import { asHeader } from '../../common/spreadsheets/list-file';
import type { RequestUser } from '../../common/types/request-user';
import { requireCompanyId } from '../../common/utils/shop-scope';
import { companyToday } from '../../common/utils/tenant-today';
import { PrismaService } from '../../prisma/prisma.service';
import { AuditService } from '../audit/audit.service';
import { changedFields, recordHrChange, type HrChange, type LeaveAction } from '../employees/hr-history';
import { loadLawValues, type LawRow } from '../hr-settings/law-values';
import { assertUnchanged } from '../hr-setup/changed-meanwhile';
import { about, BEHIND_AN_IMPORT, lockHrSetup } from '../hr-setup/hr-setup-changes';
import { assertOpenDay, firstOpenDay, refused } from '../hr-setup/refusals';
import { newestFirst, versionOn } from '../hr-setup/shift-times';
import { dayAfter, formatDay, parseDay } from '../payroll/pay-lines';
import { isFor, type Worker } from './credits';
import { writeDueCreditsOf } from './leave-credits';
import { kindInUse, leaveRestsOnRules, nameTaken, noSuchRules, noSuchType, onlyRules, rulesHaveStarted, rulesRefused, sentBefore, typeArchived, typeAskedFor, typeInUse, typeStays, yearIsGiven } from './leave-refusals';
import { isLaterThanLaw, leastOf, wrongRules, wrongSwitch, type LeaveRules, type TypeFacts } from './leave-rules';
import type { ChangeLeaveTypeDto, LeaveTypeDto, NewLeaveTypeDto, SetRulesDto } from './leave-types.dto';
import { leaveYearOf } from './leave-year';
import { keepWhatLeaveRestsOn, peopleWithLeaveAhead } from './kept-credits';
import { shareMonths } from '../hr-setup/month-lock';
import { addStartTypes, leaveHasBegun, leaveStartOf, leaveTypesOf, loadWorkers, readTypes, type StoredType } from './leave.loader';
import { FIXED_COLUMNS } from './opening-check';

type Step = { tx: Prisma.TransactionClient; companyId: string; today: Date; types: StoredType[] };
type Line = { action: LeaveAction; changes: HrChange[] };
type Done = { type: Pick<StoredType, 'id' | 'name'>; lines: Line[] };

/** The law gives these to everybody. */
const ALWAYS_IN_USE: readonly HrLeaveKind[] = ['EARNED', 'SICK', 'CASUAL'];

/** The leave types of a company. New rules are a new version with a first day, and what was given by the old ones stays. */
@Injectable()
export class LeaveTypesService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly audit: AuditService,
  ) {}

  async list(user: RequestUser): Promise<LeaveTypeDto[]> {
    const companyId = requireCompanyId(user);
    const [types, people, law, today] = await Promise.all([
      leaveTypesOf(this.prisma, companyId), loadWorkers(this.prisma, companyId), loadLawValues(this.prisma), companyToday(this.prisma, companyId),
    ]);
    return types.map((type) => shown(type, people, law, today));
  }

  add(user: RequestUser, { key, kind, name, shortName, validFrom, ...sent }: NewLeaveTypeDto): Promise<LeaveTypeDto> {
    const version = { ...tidied(sent), validFrom: parseDay(validFrom) };
    return this.change(user, async (step) => {
      const { tx, companyId, types } = step;
      const before = types.find((type) => type.key === key);
      if (before) {
        if (JSON.stringify(contentOf(before)) !== JSON.stringify(contentOf({ kind, name, shortName, versions: [version] }))) throw sentBefore();
        return { type: before, lines: [] };
      }
      if (hasKind(types, kind)) throw kindInUse('kind');
      assertNoColumn(name);
      assertNamesFree(types, { name, shortName }, { name: 'name', shortName: 'shortName' });
      await this.assertGoodRules(step, { kind, versions: [version] }, version);
      const type = await tx.hrLeaveType.create({
        data: { companyId, key, kind, name, shortName, changedById: user.id, changedAt: new Date(), versions: { create: { ...version, companyId } } }, select: { id: true, name: true },
      });
      const changes = [...changedFields({}, { leaveKind: kind, shortName }, ['leaveKind', 'shortName']), ...rulesChanged(null, version), { field: 'validFrom', from: null, to: validFrom }];
      return { type, lines: [{ action: 'LEAVE_TYPE_ADDED', changes }] };
    });
  }

  update(user: RequestUser, id: string, { version, ...dto }: ChangeLeaveTypeDto): Promise<LeaveTypeDto> {
    return this.changeOne(user, id, version, async (type, { tx, companyId, today, types }) => {
      const { name = type.name, shortName = type.shortName, archived = type.archived } = dto;
      const names = changedFields(type, { name, shortName }, ['name', 'shortName']);
      if (!names.length && archived === type.archived) return [];
      const [isArchived, isRestored] = [archived && !type.archived, !archived && type.archived];
      if (isArchived && ALWAYS_IN_USE.includes(type.kind)) throw typeStays();
      if (name !== type.name) assertNoColumn(name);
      if (!archived) {
        const others = types.filter((one) => one !== type);
        if (isRestored && hasKind(others, type.kind)) throw kindInUse('archived');
        assertNamesFree(others, { name, shortName }, { name: name === type.name ? 'archived' : 'name', shortName: shortName === type.shortName ? 'archived' : 'shortName' });
      }
      if (isArchived) {
        const until = await lastDayOfLeave(tx, companyId, id, today);
        if (until) throw typeInUse(until);
        if (await tx.hrLeaveRequest.findFirst({ where: { companyId, typeId: id, request: { status: 'WAITING' } }, select: { requestId: true } })) throw typeAskedFor();
        await writeDueCreditsOf(tx, companyId, type, today);
      }
      await tx.hrLeaveType.update({ where: { id }, data: { name, shortName, archived, ...(isRestored && { restoredOn: today }) } });
      const changed = [...names, ...(isRestored ? [{ field: 'archived', from: 'true', to: 'false' }] : [])];
      return [
        ...(changed.length ? [{ action: 'LEAVE_TYPE_CHANGED' as const, changes: changed }] : []),
        ...(isArchived ? [{ action: 'LEAVE_TYPE_ARCHIVED' as const, changes: [{ field: 'archived', from: 'false', to: 'true' }] }] : []),
      ];
    });
  }

  /** The same day replaces what was set for it. */
  setRules(user: RequestUser, id: string, { version, validFrom: day, ...sent }: SetRulesDto): Promise<LeaveTypeDto> {
    const rules = { ...tidied(sent), validFrom: parseDay(day) };
    return this.changeOne(user, id, version, async (type, step) => {
      const { tx, companyId } = step;
      if (type.archived) throw typeArchived();
      const until = versionOn(type.versions, rules.validFrom);
      const replaced = until?.validFrom?.getTime() === rules.validFrom.getTime() ? until : undefined;
      await this.assertGoodRules(step, { kind: type.kind, versions: [...type.versions.filter((one) => one !== replaced), rules] }, rules);
      if (until && until.credit !== rules.credit) await this.assertNothingGiven(step, id, rules.validFrom);
      const changes = rulesChanged(until ?? null, rules);
      if (changes.length) await this.assertLeaveStays(step, type, [...type.versions.filter((one) => one !== replaced), rules], until?.credit === rules.credit);
      // For a later day the same rules are a change: what holds before that day can still become something else.
      if (replaced && !changes.length) return [];
      if (replaced) await tx.hrLeaveTypeVersion.update({ where: { id: replaced.id }, data: rules });
      else await tx.hrLeaveTypeVersion.create({ data: { ...rules, typeId: id, companyId } });
      return [{ action: 'LEAVE_TYPE_CHANGED', changes: [{ field: 'validFrom', from: null, to: day }, ...changes] }];
    });
  }

  /** Only rules that have not started: days were given by the others. */
  takeBack(user: RequestUser, id: string, versionId: string, version?: number): Promise<LeaveTypeDto> {
    return this.changeOne(user, id, version, async (type, step) => {
      const { tx, companyId, today } = step;
      if (type.archived) throw typeArchived();
      const rules = type.versions.find((one) => one.id === versionId);
      if (!rules) throw noSuchRules();
      if (!rules.validFrom || rules.validFrom <= today) throw rulesHaveStarted();
      const versions = type.versions.filter((one) => one !== rules);
      if (!versions.length) throw onlyRules();
      const wrong = wrongSwitch({ kind: type.kind, versions }, await leaveStartOf(tx, companyId, today));
      if (wrong) throw rulesRefused(wrong);
      const isSameWay = versionOn(versions, rules.validFrom)?.credit === rules.credit;
      // Days of a coming year are written ahead where leave rests on them.
      if (!isSameWay) await this.assertNothingGiven(step, id, rules.validFrom);
      await this.assertLeaveStays(step, type, versions, isSameWay);
      await tx.hrLeaveTypeVersion.delete({ where: { id: versionId } });
      return [{ action: 'LEAVE_TYPE_CHANGED', changes: [{ field: 'validFrom', from: formatDay(rules.validFrom), to: null }, ...rulesChanged(rules, versionOn(versions, rules.validFrom) ?? null)] }];
    });
  }

  /** Approved leave that lies ahead keeps the days it was paid from, or the rules cannot change like this. */
  private async assertLeaveStays({ tx, companyId }: Step, type: StoredType, versions: TypeFacts['versions'], sameWay: boolean) {
    const without = await keepWhatLeaveRestsOn(tx, companyId, { people: await peopleWithLeaveAhead(tx, companyId, type.id), types: [type] }, (person) => [person, { ...type, versions }], { sameWay });
    if (without.length) throw leaveRestsOnRules(without);
  }

  /** `versions`: all of the type as they would be afterwards. */
  private async assertGoodRules({ tx, companyId, today }: Step, type: Pick<StoredType, 'kind'> & { versions: (LeaveRules & { validFrom: Date | null })[] }, rules: LeaveRules & { validFrom: Date }) {
    // Leave can start in the past as long as nobody has a balance, and the rules then hold from there.
    assertOpenDay('validFrom', formatDay(rules.validFrom), today, (await leaveHasBegun(tx, companyId)) ? today : firstOpenDay(today));
    const wrong = wrongRules(type.kind, rules, leastOf(await loadLawValues(tx), type.kind, rules.validFrom)) ?? wrongSwitch(type, await leaveStartOf(tx, companyId, today));
    if (wrong) throw rulesRefused(wrong);
  }

  /** Before the days are given in another way: the same year by the month and as a whole would come twice. */
  private async assertNothingGiven({ tx, companyId, today }: Step, typeId: string, day: Date) {
    const start = await leaveStartOf(tx, companyId, today);
    if (!start) return;
    const year = leaveYearOf(day, start.yearStart);
    const given = await tx.hrLeaveLine.findFirst({ where: { companyId, typeId, kind: 'CREDIT', day: { gte: year.from, lte: year.to } }, select: { id: true } });
    if (given) throw yearIsGiven(dayAfter(year.to));
  }

  /** `work` answers with nothing when nothing changes: then the version stays. */
  private changeOne(user: RequestUser, id: string, opened: number | undefined, work: (type: StoredType, step: Step) => Promise<Line[]>): Promise<LeaveTypeDto> {
    return this.change(user, async (step) => {
      const { tx, types } = step;
      const type = types.find((one) => one.id === id);
      if (!type) throw noSuchType();
      const { version, changedById, changedAt } = type;
      await assertUnchanged(tx, opened, changedAt && { version, changedById, changedAt });
      const lines = await work(type, step);
      if (!lines.length) return { type, lines };
      return { type: await tx.hrLeaveType.update({ where: { id }, data: { version: { increment: 1 }, changedById: user.id, changedAt: new Date() }, select: { id: true, name: true } }), lines };
    });
  }

  /** One change at a time, with its lines in the history, answered with the type as it is afterwards. */
  private async change(user: RequestUser, work: (step: Step) => Promise<Done>): Promise<LeaveTypeDto> {
    const companyId = requireCompanyId(user);
    const { type: { id, name }, lines } = await this.prisma.$transaction(async (tx) => {
      // Archiving a type writes days for people, and there the lock of the months comes first.
      await shareMonths(tx, companyId);
      await lockHrSetup(tx, companyId, 'leave');
      await addStartTypes(tx, companyId);
      const done = await work({ tx, companyId, today: await companyToday(tx, companyId), types: await readTypes(tx, companyId) });
      for (const { action, changes } of done.lines) await recordHrChange(tx, user, { action, changes: [about('leaveType', done.type.name), ...changes] });
      return done;
    }, BEHIND_AN_IMPORT);
    for (const { action, changes } of lines) {
      // Which fields, never how many days: those are in the HR history only.
      const newValues = { event: action, name, changedFields: changes.map(({ field }) => field) };
      await this.audit.logTenant(user, { action: action === 'LEAVE_TYPE_ADDED' ? AuditAction.CREATE : AuditAction.UPDATE, entityType: 'HR_LEAVE_TYPE', entityId: id, newValues });
    }
    return (await this.list(user)).find((type) => type.id === id)!;
  }
}

/** Of approved leave that is not over yet, whether its days count now or not: the last day of the latest one. */
async function lastDayOfLeave(tx: Prisma.TransactionClient, companyId: string, typeId: string, today: Date): Promise<Date | null> {
  const { _max: { lastDay } } = await tx.hrLeaveRequest.aggregate({ where: { companyId, typeId, lastDay: { gte: today }, request: { status: 'APPROVED' } }, _max: { lastDay: true } });
  return lastDay;
}

const hasKind = (types: readonly StoredType[], kind: HrLeaveKind) => kind !== 'OTHER' && types.some((type) => !type.archived && type.kind === kind);

/** The file with opening balances has a column for each type, so names are compared as its header is read. */
function assertNoColumn(name: string) {
  const column = FIXED_COLUMNS.find((one) => asHeader(one) === asHeader(name));
  if (column) throw refused('name', `Choose another name. "${column}" is a column of the file with opening balances.`);
}
/** `fields`: which field of the page a taken name belongs to. */
function assertNamesFree(others: readonly StoredType[], names: Pick<StoredType, 'name' | 'shortName'>, fields: { name: string; shortName: string }) {
  for (const which of ['name', 'shortName'] as const) {
    const taken = others.find((type) => !type.archived && asHeader(type[which]) === asHeader(names[which]));
    if (taken) throw nameTaken(fields[which], taken[which]);
  }
}

/** The same people in another order are the same rules. */
const tidied = <T extends LeaveRules>(rules: T): T => ({ ...rules, forWhom: [...rules.forWhom].sort() });

/** As the history shows them. */
const textOf = ({ credit, days, afterMonths, joining, carryOver, halfDays, forWhom, onlyHr }: LeaveRules) => ({
  credit, daysAYear: days, afterMonths, joining, carryOver: carryOver ?? 'NO_LIMIT', halfDays, forWhom: forWhom.join(', ') || 'EVERYBODY', onlyHr,
});
const RULES = ['credit', 'daysAYear', 'afterMonths', 'joining', 'carryOver', 'halfDays', 'forWhom', 'onlyHr'] as const;
const rulesChanged = (before: LeaveRules | null, after: LeaveRules | null) => changedFields<ReturnType<typeof textOf>>(before ? textOf(before) : {}, after ? textOf(after) : {}, RULES);

/** What was sent when the type was added. */
function contentOf({ kind, name, shortName, versions }: Pick<StoredType, 'kind' | 'name' | 'shortName'> & { versions: (LeaveRules & { validFrom: Date | null })[] }) {
  const first = newestFirst(versions).at(-1)!;
  return [kind, name, shortName, first.validFrom, textOf(first)];
}

function shown(type: StoredType, people: readonly Worker[], law: readonly LawRow[], today: Date): LeaveTypeDto {
  const { id, kind, name, shortName, archived, version } = type;
  const current = versionOn(type.versions, today);
  return {
    id, kind, name, shortName, archived, version,
    people: archived ? 0 : people.filter((person) => isFor(person, type, today)).length,
    least: leastOf(law, kind, today),
    versions: newestFirst(type.versions).map((rules) => ({
      ...rules,
      validFrom: rules.validFrom && formatDay(rules.validFrom),
      state: rules === current ? 'CURRENT' : rules.validFrom && rules.validFrom > today ? 'COMING' : 'PAST',
      warnings: isLaterThanLaw(kind, rules.credit) ? ['LATER_THAN_LAW'] : [],
    })),
  };
}
