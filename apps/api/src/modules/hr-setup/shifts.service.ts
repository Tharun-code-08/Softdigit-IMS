import { ConflictException, Injectable, NotFoundException } from '@nestjs/common';
import { AuditAction, Prisma } from '@prisma/client';
import type { RequestUser } from '../../common/types/request-user';
import { requireCompanyId } from '../../common/utils/shop-scope';
import { companyToday } from '../../common/utils/tenant-today';
import { PrismaService } from '../../prisma/prisma.service';
import { AuditService } from '../audit/audit.service';
import { changedFields, recordHrChange, type HrChange, type SetupAction } from '../employees/hr-history';
import { formatDay, parseDay } from '../payroll/pay-lines';
import { about, lockHrSetup } from './hr-setup-changes';
import { refused, taken } from './refusals';
import { peopleWithShift } from './roster.loader';
import { newestFirst, shiftHours, toMinutes, toTime, versionOn, wrongTime, type ShiftTimes } from './shift-times';
import type { ChangeShiftDto, NewShiftDto, NewShiftVersionDto, ShiftDto } from './shifts.dto';

type Tx = Prisma.TransactionClient;
type ShiftRow = Prisma.ShiftGetPayload<{ include: { versions: true } }>;
type Times = ShiftTimes & { graceMinutes: number };
/** Times as people see them, in the body, the answer and the history. */
type TimesText = Pick<NewShiftDto, 'starts' | 'ends' | 'restFrom' | 'restTo' | 'graceMinutes'>;
type Line = { action: SetupAction; changes: HrChange[] };

const TIMES = ['starts', 'ends', 'restFrom', 'restTo', 'graceMinutes'] as const satisfies (keyof TimesText)[];

/** The shifts of a company. New times are a new version with a first day, so days before keep the times they had. */
@Injectable()
export class ShiftsService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly audit: AuditService,
  ) {}

  async list(user: RequestUser): Promise<ShiftDto[]> {
    const companyId = requireCompanyId(user);
    const [shifts, today] = await Promise.all([
      this.prisma.shift.findMany({ where: { companyId }, include: { versions: true }, orderBy: [{ archived: 'asc' }, { name: 'asc' }, { id: 'asc' }] }),
      companyToday(this.prisma, companyId),
    ]);
    return shifts.map((shift) => shown(shift, today));
  }

  async add(user: RequestUser, dto: NewShiftDto): Promise<ShiftDto> {
    const times = timesOf(dto);
    return this.change(user, async (tx, companyId) => {
      await this.assertNameFree(tx, companyId, dto.name, 'name');
      const { id } = await tx.shift.create({ data: { companyId, name: dto.name, versions: { create: { ...times, companyId } } } });
      return { id, lines: [{ action: 'SHIFT_ADDED', changes: changedFields<TimesText>({}, textOf(times), TIMES) }] };
    });
  }

  async update(user: RequestUser, id: string, dto: ChangeShiftDto): Promise<ShiftDto> {
    return this.change(user, async (tx, companyId, today) => {
      const shift = await this.get(tx, companyId, id);
      const { name = shift.name, archived = shift.archived } = dto;
      const [renamed, moved] = [name !== shift.name, archived !== shift.archived];
      if (!archived && (renamed || moved)) await this.assertNameFree(tx, companyId, name, renamed ? 'name' : 'archived', id);
      if (moved && archived) await this.assertNobodyHas(tx, companyId, id, today);
      if (renamed || moved) await tx.shift.update({ where: { id }, data: { name, archived } });
      return {
        id,
        lines: [
          ...(renamed ? [{ action: 'SHIFT_RENAMED' as const, changes: [{ field: 'name', from: shift.name, to: name }] }] : []),
          ...(moved ? [{ action: archived ? ('SHIFT_ARCHIVED' as const) : ('SHIFT_RESTORED' as const), changes: [{ field: 'archived', from: String(shift.archived), to: String(archived) }] }] : []),
        ],
      };
    });
  }

  async addVersion(user: RequestUser, id: string, dto: NewShiftVersionDto): Promise<ShiftDto> {
    const times = timesOf(dto);
    const validFrom = parseDay(dto.validFrom);
    return this.change(user, async (tx, companyId, today) => {
      const shift = await this.get(tx, companyId, id);
      if (shift.archived) throw new ConflictException('This shift is in the archive. Take it out first.');
      if (validFrom < today) throw refused('validFrom', 'Choose today or a later day. Days before keep the old times.');
      const until = holdsOn(shift, validFrom);
      const changes = changedFields<TimesText>(textOf(until), textOf(times), TIMES);
      const sameDay = until.validFrom?.getTime() === validFrom.getTime();
      // Only for the same day: the times before it can still change, and then this day would get others than were asked for.
      if (sameDay && !changes.length) return { id, lines: [] };
      // A second change for the same day replaces the first one.
      if (sameDay) await tx.shiftVersion.update({ where: { id: until.id }, data: times });
      else await tx.shiftVersion.create({ data: { ...times, validFrom, shiftId: id, companyId } });
      return { id, lines: [{ action: 'SHIFT_TIMES_CHANGED', changes: [{ field: 'validFrom', from: null, to: dto.validFrom }, ...changes] }] };
    });
  }

  /** Only a version that has not started: people have worked by the others. */
  async takeBack(user: RequestUser, id: string, versionId: string): Promise<ShiftDto> {
    return this.change(user, async (tx, companyId, today) => {
      const shift = await this.get(tx, companyId, id);
      const version = shift.versions.find((one) => one.id === versionId);
      if (!version) throw new NotFoundException('This change was not found. It may have been taken back already.');
      if (!version.validFrom || version.validFrom <= today) throw new ConflictException('These times have started. Change the times from today or a later day instead.');
      await tx.shiftVersion.delete({ where: { id: versionId } });
      const instead = holdsOn({ versions: shift.versions.filter((one) => one !== version) }, version.validFrom);
      return { id, lines: [{ action: 'SHIFT_CHANGE_TAKEN_BACK', changes: [{ field: 'validFrom', from: formatDay(version.validFrom), to: null }, ...changedFields<TimesText>(textOf(version), textOf(instead), TIMES)] }] };
    });
  }

  /** One change at a time, with its lines in the history, answered with the shift as it is afterwards. */
  private async change(user: RequestUser, work: (tx: Tx, companyId: string, today: Date) => Promise<{ id: string; lines: Line[] }>): Promise<ShiftDto> {
    const companyId = requireCompanyId(user);
    const { shift, lines, today } = await this.prisma.$transaction(async (tx) => {
      await lockHrSetup(tx, companyId, 'shifts');
      const today = await companyToday(tx, companyId);
      const { id, lines } = await work(tx, companyId, today);
      const shift = await this.get(tx, companyId, id);
      for (const { action, changes } of lines) await recordHrChange(tx, user, { action, changes: [about('shift', shift.name), ...changes] });
      return { shift, lines, today };
    });
    for (const { action, changes } of lines) {
      await this.audit.logTenant(user, { action: action === 'SHIFT_ADDED' ? AuditAction.CREATE : AuditAction.UPDATE, entityType: 'SHIFT', entityId: shift.id, newValues: { event: action, name: shift.name, changes } });
    }
    return shown(shift, today);
  }

  private async get(tx: Tx, companyId: string, id: string): Promise<ShiftRow> {
    const shift = await tx.shift.findFirst({ where: { id, companyId }, include: { versions: true } });
    if (!shift) throw new NotFoundException('Shift not found.');
    return shift;
  }

  /** The roster gives a shift under the same lock, so nobody gets it while it goes into the archive. */
  private async assertNobodyHas(tx: Tx, companyId: string, id: string, today: Date) {
    const people = await peopleWithShift(tx, companyId, id, today);
    if (people) throw taken('archived', `${people === 1 ? '1 person has' : `${people} people have`} this shift today or later. Give them another shift first.`);
  }

  /** Compared as the unique index does. Not Prisma's insensitive mode, where _ and % stand for other letters. */
  private async assertNameFree(tx: Tx, companyId: string, name: string, field: 'name' | 'archived', exceptId: string | null = null) {
    const [other] = await tx.$queryRaw<{ name: string }[]>`
      SELECT name FROM shifts WHERE company_id = ${companyId}::uuid AND NOT archived AND lower(name) = lower(${name}) AND id IS DISTINCT FROM ${exceptId}::uuid LIMIT 1`;
    if (other) throw taken(field, `There is already a shift called "${other.name}".`);
  }
}

function timesOf(dto: TimesText): Times {
  const times = {
    starts: toMinutes(dto.starts), ends: toMinutes(dto.ends),
    restFrom: dto.restFrom === null ? null : toMinutes(dto.restFrom), restTo: dto.restTo === null ? null : toMinutes(dto.restTo),
    graceMinutes: dto.graceMinutes,
  };
  const wrong = wrongTime(times);
  if (wrong) throw refused(wrong.field, wrong.message);
  return times;
}

const textOf = ({ starts, ends, restFrom, restTo, graceMinutes }: Times): TimesText => ({
  starts: toTime(starts), ends: toTime(ends), restFrom: restFrom === null ? null : toTime(restFrom), restTo: restTo === null ? null : toTime(restTo), graceMinutes,
});

/** Every shift has a version that holds from any day, so one always holds. */
const holdsOn = (shift: Pick<ShiftRow, 'versions'>, day: Date) => versionOn(shift.versions, day)!;

function shown(shift: ShiftRow, today: Date): ShiftDto {
  const current = holdsOn(shift, today);
  return {
    id: shift.id, name: shift.name, archived: shift.archived,
    versions: newestFirst(shift.versions).map((version) => ({
      id: version.id, ...textOf(version), validFrom: version.validFrom && formatDay(version.validFrom),
      state: version === current ? 'CURRENT' : version.validFrom && version.validFrom > today ? 'COMING' : 'PAST',
      ...shiftHours(version),
    })),
  };
}
