import { Injectable } from '@nestjs/common';
import { AuditAction, type HrDueFileKind, type HrPayInput, Prisma, RoleName } from '@prisma/client';
import { createHash } from 'node:crypto';
import type { RequestUser } from '../../../common/types/request-user';
import { runSerializableTxWithRetry } from '../../../common/utils/serializable-tx';
import { PrismaService } from '../../../prisma/prisma.service';
import { AuditService } from '../../audit/audit.service';
import { isSameNumber, markNumber, openEmployeeSecret } from '../../employees/employee-secrets';
import { recordHrChange, recordHrChanges } from '../../employees/hr-history';
import { lawOn, TAMIL_NADU } from '../../hr-settings/law-values';
import { refused } from '../../hr-setup/refusals';
import { loadPayDaysOf } from '../../hr-months/pay-days';
import { unpaidDaysOf } from '../month/closed-month';
import type { LineDetail } from '../month/month-lines';
import { monthOf } from '../month-pay';
import { daysInclusive, formatDay, parseDay } from '../pay-lines';
import { monthText } from '../pay-months';
import { groupBy } from '../run-staff';
import { type FiledPerson, openForFile, pfByPerson, type PfPart, splitAnew, toFiled } from './due-amounts';
import { type Due, named } from './due-kinds';
import { alreadyFiled, baseNotApproved, fileStopped, laterReturn, noDue, noFile, nothingOpen, ownersFile } from './due-refusals';
import { isFromBefore } from './due-rules';
import { APPROVED } from './dues.loader';
import type { ApproveDueFileDto, DueDto, DueFileCheckDto, MakeDueFileDto, PfFindingDto } from './dues.dto';
import { DuesService, filedIn } from './dues.service';
import { type PfFinding, portalFindings } from './pf-checks';
import type { PfAmounts, PfMember, PfMonthPerson } from './pf-fields';
import { PF_LAYOUT, pfArrearsFile, type PfFile, pfMonthFile } from './pf-file';

export type DueDownload = { name: string; content: Buffer };
/** `standsOn`: the approved returns that were subtracted. */
type Made = { file: PfFile; people: FiledPerson[]; standsOn: string[] };
type Asked = { what: HrDueFileKind; ownerOnly?: boolean; signAtEnd?: boolean };
const NOTHING = new Prisma.Decimal(0);

/**
 * The files that an employer uploads for PF. A file itself is not kept: only who is in it and with which amounts. Once the portal
 * has approved the return, those people and amounts count as filed, and only what comes on top goes into another file. The
 * people whom only the Owner sees are never in a file with the others.
 */
@Injectable()
export class DueFilesService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly audit: AuditService,
    private readonly dues: DuesService,
  ) {}

  /** What stops the file and what HR has to know, before anybody makes it. */
  async check(user: RequestUser, id: string, asked: Asked): Promise<DueFileCheckDto> {
    const { file, people } = await this.build(user, id, asked);
    return { people: people.length, stops: file.stops, warnings: file.warnings };
  }

  /** What has changed since the approved returns and goes into no file. */
  async corrections(user: RequestUser, id: string): Promise<PfFindingDto[]> {
    const { companyId, due, facts } = await this.dues.open(user, id);
    if (due.kind !== 'PF') throw noDue();
    return this.toCorrect(companyId, [...pfByPerson(facts.parts.pf).values()], (await this.approvedOf(companyId, due)).flatMap(filedIn));
  }

  async make(user: RequestUser, id: string, dto: MakeDueFileDto): Promise<DueDownload> {
    const { companyId, due, file, people, standsOn } = await this.build(user, id, dto);
    if (file.text === null) throw fileStopped(file);
    const { what, ownerOnly = false } = dto;
    const content = Buffer.from(file.text, 'utf8');
    await this.prisma.$transaction(async (tx) => {
      const { id: fileId } = await tx.hrDueFile.create({
        data: { companyId, kind: due.kind, period: due.period, what, ownerOnly, people, standsOn, sha256: createHash('sha256').update(content).digest('hex'), madeById: user.id, madeAt: new Date() }, select: { id: true },
      });
      await recordFile(tx, user, 'PAY_DUE_FILE_MADE', due, { id: fileId, what, ownerOnly, people }, { withCount: true });
    });
    // Others than the Owner read the general log, also after somebody in the file was hidden: it has no number of people, and nothing
    // about a file of the Owner's.
    if (!ownerOnly) {
      await this.audit.logRequired({ companyId, userId: user.id, action: AuditAction.EXPORT_REPORT, entityType: 'PAYROLL_DUE', newValues: { due: due.kind, month: monthText(due.period), file: what } });
    }
    return { name: `pf-${what === 'MONTH' ? 'return' : 'arrears'}-${monthText(due.period)}${ownerOnly ? '-owner' : ''}.txt`, content };
  }

  /** The portal has approved the return with this file, or that was entered by mistake. */
  async approve(user: RequestUser, id: string, fileId: string, { approvedOn }: ApproveDueFileDto): Promise<DueDto> {
    const { companyId, due, loaded, facts, today } = await this.dues.open(user, id);
    const day = approvedOn ? parseDay(approvedOn) : null;
    if (day && day > today) throw refused('approvedOn', 'The day cannot be after today.');
    await runSerializableTxWithRetry(this.prisma, async (tx) => {
      const files = await tx.hrDueFile.findMany({ where: { companyId, kind: due.kind, period: due.period } });
      const file = files.find((one) => one.id === fileId);
      if (!file || (file.ownerOnly && user.role !== RoleName.OWNER)) throw noFile();
      if (day && day < parseDay(formatDay(file.madeAt))) throw refused('approvedOn', 'Choose a day on or after the day on which the file was made.');
      const inFile = new Set(filedIn(file).map(({ employeeId }) => employeeId));
      const sharing = files.filter((one) => one !== file && one.approvedOn && filedIn(one).some(({ employeeId }) => inFile.has(employeeId)));
      // Two files that were made from the same people: only one of them can count. Arrears stand on the returns that were subtracted for them.
      if (day && !file.approvedOn) {
        if (sharing.some((one) => !file.standsOn.includes(one.id))) throw alreadyFiled();
        if (file.standsOn.some((baseId) => !files.some((one) => one.id === baseId && one.approvedOn))) throw baseNotApproved();
      }
      if (!day && sharing.some((one) => one.standsOn.includes(fileId))) throw laterReturn();
      if (!day && !file.approvedOn) return;
      await tx.hrDueFile.update({ where: { id: fileId }, data: day ? { approvedOn: day, approvedById: user.id, approvedAt: new Date() } : { approvedOn: null, approvedById: null, approvedAt: null } });
      await recordFile(tx, user, 'PAY_DUE_FILE_APPROVED', due, { ...file, people: filedIn(file) }, { approved: { from: file.approvedOn && formatDay(file.approvedOn), to: approvedOn }, withCount: !facts.hasOwnersRun && !isFromBefore(file.madeAt, loaded.hiddenSince) });
    });
    return this.dues.one(user, companyId, due, today);
  }

  private async build(user: RequestUser, id: string, { what, ownerOnly = false, signAtEnd = false }: Asked): Promise<Made & { companyId: string; due: Due }> {
    if (ownerOnly && user.role !== RoleName.OWNER) throw ownersFile();
    const { companyId, due, loaded, facts } = await this.dues.open(user, id);
    if (due.kind !== 'PF') throw noDue();
    const approved = await this.approvedOf(companyId, due);
    const [members, filed] = [[...pfByPerson(facts.parts.pf).values()].filter(({ isOwners }) => isOwners === ownerOnly), approved.flatMap(filedIn)];
    const open = openForFile(members, filed);
    const wanted: { employeeId: string; pf: PfAmounts }[] = what === 'MONTH' ? open.month : open.arrears;
    if (!wanted.length) throw nothingOpen();
    const { percent } = lawOn(loaded.law, 'PF_PENSION', TAMIL_NADU, due.month.end)!;
    const layout = signAtEnd ? { ...PF_LAYOUT, lineEnd: `${PF_LAYOUT.separator}${PF_LAYOUT.lineEnd}` } : PF_LAYOUT;
    const about = await this.peopleOf(companyId, due, wanted.map(({ employeeId }) => employeeId), ownerOnly);
    const lines = wanted.map(({ employeeId, pf }) => ({ ...about(employeeId), ...pf })).sort((a, b) => a.name.localeCompare(b.name) || (a.employeeId < b.employeeId ? -1 : 1));
    const file = what === 'MONTH' ? pfMonthFile(lines, due.month, percent, layout) : pfArrearsFile(lines, percent, layout);
    // Whoever has no UAN is not in the text, and so is not filed.
    const people = lines.flatMap((person) => (person.uan ? [toFiled(person.employeeId, person, markNumber({ companyId, employeeId: person.employeeId, kind: 'UAN' }, person.uan))] : []));
    const inFile = new Set(people.map(({ employeeId }) => employeeId));
    const standsOn = approved.filter((one) => filedIn(one).some(({ employeeId }) => inFile.has(employeeId))).map((one) => one.id);
    return { companyId, due, people, standsOn, file: { ...file, warnings: [...file.warnings, ...(await this.toCorrect(companyId, members, filed))] } };
  }

  private approvedOf(companyId: string, { kind, period }: Due) {
    return this.prisma.hrDueFile.findMany({ where: { companyId, kind, period, approvedOn: { not: null } }, orderBy: [{ madeAt: 'asc' }, { id: 'asc' }], select: { id: true, people: true } });
  }

  /** `filed`: the oldest first, because the return of the month is the one that has to be corrected. */
  private async toCorrect(companyId: string, members: PfPart[], filed: FiledPerson[]): Promise<PfFinding[]> {
    const split = splitAnew(members, filed);
    const first = new Map([...filed].reverse().map((person) => [person.employeeId, person.uan]));
    const ids = members.map(({ employeeId }) => employeeId).filter((employeeId) => first.has(employeeId));
    if (!ids.length) return [];
    const people = await this.prisma.employee.findMany({ where: { companyId, id: { in: ids } }, orderBy: [{ name: 'asc' }, { id: 'asc' }], select: { id: true, name: true, secrets: { where: { kind: 'UAN' } } } });
    return people.flatMap(({ id: employeeId, name, secrets: [secret] }) => {
      const [uan, was] = [secret ? openEmployeeSecret(secret) : null, first.get(employeeId)];
      return portalFindings({ employeeId, name, uan }, { isSplit: split.has(employeeId), hasOtherUan: !!uan && !!was && !isSameNumber({ companyId, employeeId, kind: 'UAN' }, uan, was) });
    });
  }

  /**
   * What the file needs of people beside their PF: the number, the pay of the month and its unpaid days. The pay is everything that was
   * ever paid for this month: a later run can bring arrears for it, and those are not pay of the month in which they come. With them the
   * unpaid days are those that this run went by, because a day that was put right since is paid by it.
   */
  private async peopleOf(companyId: string, { period }: Due, ids: string[], ownerOnly: boolean): Promise<(employeeId: string) => PfMember & Omit<PfMonthPerson, keyof PfAmounts>> {
    const ofPeople = { companyId, employeeId: { in: ids }, run: { ...APPROVED, ...(ownerOnly ? {} : { ownerOnly: false }) } };
    const [employees, secrets, payslips, arrears, typed] = await Promise.all([
      this.prisma.employee.findMany({ where: { companyId, id: { in: ids } }, select: { id: true, name: true, joiningDate: true, exitDate: true } }),
      this.prisma.employeeSecret.findMany({ where: { companyId, employeeId: { in: ids }, kind: 'UAN' } }),
      this.prisma.payslip.findMany({
        where: { ...ofPeople, forYear: period.getUTCFullYear(), forMonth: period.getUTCMonth() + 1 },
        select: { employeeId: true, lines: { where: { type: 'EARNING', source: { not: 'ARREARS' } }, select: { source: true, amount: true, detail: true } } },
      }),
      this.prisma.payslipLine.findMany({ where: { type: 'EARNING', source: 'ARREARS', month: period, payslip: ofPeople }, select: { amount: true, payslip: { select: { employeeId: true, run: { select: { reviewedAt: true } } } } } }),
      this.prisma.hrPayInput.findMany({ where: { companyId, employeeId: { in: ids }, kind: 'UNPAID_DAYS', month: period, runId: null }, select: { employeeId: true, number: true, enteredAt: true, takenOutAt: true } }),
    ]);
    const [personOf, uanOf, slipsOf] = [new Map(employees.map((person) => [person.id, person])), new Map(secrets.map((secret) => [secret.employeeId, openEmployeeSecret(secret)])), groupBy(payslips, ({ employeeId }) => employeeId)];
    const [arrearsOf, typedOf] = [groupBy(arrears, ({ payslip }) => payslip.employeeId), groupBy(typed, ({ employeeId }) => employeeId)];
    // Every line of the pay per month has the same number. Somebody who is paid by the hour has none.
    const monthFor = (employeeId: string) =>
      (slipsOf.get(employeeId) ?? []).flatMap(({ lines }) => lines).filter(({ source }) => source === 'PAY').map(({ detail }) => detail as LineDetail | null).find((detail): detail is PaidMonth => detail?.of === 'MONTH');
    const settledAt = (employeeId: string) =>
      (arrearsOf.get(employeeId) ?? []).reduce<Date | null>((last, { payslip: { run: { reviewedAt } } }) => (reviewedAt && (!last || reviewedAt > last) ? reviewedAt : last), null);
    const closedThen = await this.closedThen(companyId, period, ids.flatMap((employeeId) => {
      const [month, at] = [monthFor(employeeId), settledAt(employeeId)];
      return month?.closed && at ? [{ employeeId, month, at }] : [];
    }));
    return (employeeId) => {
      const { name, joiningDate, exitDate } = personOf.get(employeeId)!;
      const pay = (slipsOf.get(employeeId) ?? []).flatMap(({ lines }) => lines);
      const since = arrearsOf.get(employeeId) ?? [];
      const [month, at] = [monthFor(employeeId), settledAt(employeeId)];
      const unpaidDays = !month ? 0 : (closedThen.get(employeeId) ?? (at && !month.closed ? typedThen(typedOf.get(employeeId) ?? [], at) : month.unpaidDays));
      return {
        employeeId, name, uan: uanOf.get(employeeId) ?? null, joiningDate, exitDate,
        gross: [...pay, ...since].reduce((sum, { amount }) => sum.plus(amount), NOTHING), unpaidDays: Number(unpaidDays),
      };
    };
  }

  /** The unpaid days of a month from attendance, by its closed days as they counted at a moment. */
  private async closedThen(companyId: string, period: Date, people: { employeeId: string; month: PaidMonth; at: Date }[]): Promise<ReadonlyMap<string, number>> {
    const { start, end } = monthOf(period);
    const found = await Promise.all([...groupBy(people, ({ at }) => at.toISOString()).values()].map(async (some) => {
      const daysOf = await loadPayDaysOf(this.prisma, companyId, some.map(({ employeeId }) => employeeId), [start, end], some[0].at);
      return some.flatMap(({ employeeId, month: { employed: { from, to }, closed } }): [string, number][] => {
        const days = (daysOf.get(employeeId) ?? []).filter(({ date }) => date >= from && date <= to);
        return days.length ? [[employeeId, unpaidDaysOf(days, daysInclusive(parseDay(from), parseDay(to)), !!closed?.esiPays)]] : [];
      });
    }));
    return new Map(found.flat());
  }
}

type PaidMonth = Extract<LineDetail, { of: 'MONTH' }>;
/** The number that counted at a moment. Nothing typed is 0. */
const typedThen = (typed: readonly Pick<HrPayInput, 'number' | 'enteredAt' | 'takenOutAt'>[], at: Date) =>
  typed.find(({ enteredAt, takenOutAt }) => enteredAt <= at && (!takenOutAt || takenOutAt > at))?.number ?? 0;

type RecordedFile = { id: string; what: HrDueFileKind; ownerOnly: boolean; people: FiledPerson[] };
/** A file that only the Owner has is a line about each person in it, which nobody else ever reads. */
async function recordFile(tx: Prisma.TransactionClient, user: RequestUser, action: 'PAY_DUE_FILE_MADE' | 'PAY_DUE_FILE_APPROVED', due: Due, { what, ownerOnly, people }: RecordedFile, { approved, withCount }: { approved?: { from: string | null; to: string | null }; withCount: boolean }): Promise<void> {
  const changes = [...named(due), { field: 'dueFile', to: what }, ...(approved ? [{ field: 'approvedOn', ...approved }] : [])];
  if (ownerOnly) await recordHrChanges(tx, user, { action, people: people.map(({ employeeId }) => ({ employeeId, ownerOnly, changes })) });
  else await recordHrChange(tx, user, { action, changes: [...changes, ...(withCount ? [{ field: 'employeeCount', to: String(people.length) }] : [])] });
}
