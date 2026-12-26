import { ConflictException, Injectable, NotFoundException } from '@nestjs/common';
import { AuditAction, type HrPayInput, type HrPayInputKind, Prisma } from '@prisma/client';
import { assertPayShown, isPayHiddenFrom } from '../../../common/auth/hidden-pay';
import { HrOffice, isOwnerOrHr } from '../../../common/auth/hr-office.service';
import { holdsPermission } from '../../../common/auth/permission-catalog';
import { lockEmployee } from '../../../common/auth/staff-phones';
import type { RequestUser } from '../../../common/types/request-user';
import { runSerializableTxWithRetry } from '../../../common/utils/serializable-tx';
import { requireCompanyId } from '../../../common/utils/shop-scope';
import { companyToday } from '../../../common/utils/tenant-today';
import { PrismaService } from '../../../prisma/prisma.service';
import { AuditService } from '../../audit/audit.service';
import { type HrChange, type PayInputAction, recordHrChange, recordHrChanges } from '../../employees/hr-history';
import { changedMeanwhile } from '../../hr-setup/changed-meanwhile';
import { refused } from '../../hr-setup/refusals';
import { byName } from '../../hr-setup-list/setup-facts';
import { monthOf, type PayMonth } from '../month-pay';
import { formatDay } from '../pay-lines';
import { kindMissing } from '../pay-line-writes';
import { monthInWords, monthsLater, monthStart, monthText } from '../pay-months';
import { assertOwnersRuns, isOwners, seesOwnersRuns } from '../run/whose-month';
import { groupBy } from '../run-staff';
import { lastDayOfOldPart } from '../setup/old-deductions';
import { firstPayMonth } from '../setup/setup.loader';
import { money } from '../statutory/pay-view';
import { addUp, MONTHS_BACK } from './finished';
import { type LoadedMonth, type LoadedPart, type LoadedPerson, loadMonth } from './month.loader';
import type { ClosedDaysDto, MaternityDto, MissedPfDto, NewPayInputDto, PayInputDto, PayInputsDto } from './pay-inputs.dto';
import { closedSums, hasMaternity, type AttendanceRules } from './closed-month';
import { closedOf, employedIn, maternityPaidBy, missingPf, type MonthCompany, type MonthPerson, openDaysIn, periodsWithoutExtras, untimedOf, whyNotIn, worksOf } from './person-month';
import { inputMonth, isNumberKind, numbersFor, type NumberKind, wrongNumber } from './typed-inputs';

type Tx = Prisma.TransactionClient;
type Typed = Pick<HrPayInput, 'kind' | 'amount' | 'number' | 'missedMonth' | 'paidBy' | 'consent'>;
/** What somebody sent, with nothing that does not belong to its kind. */
type Sent = Typed & Pick<HrPayInput, 'employeeId' | 'month' | 'componentId' | 'reason'>;

const WITH_PART = { component: { select: { id: true, code: true, name: true } } } satisfies Prisma.HrPayInputInclude;
type WithPart = Prisma.HrPayInputGetPayload<{ include: typeof WITH_PART }>;

const isUniqueViolation = (error: unknown) => error instanceof Prisma.PrismaClientKnownRequestError && error.code === 'P2002';
const notInRun = (message: string) => new ConflictException({ message, code: 'NOT_IN_RUN' });

/** How the history calls a number. */
const FIELDS: Record<NumberKind, string> = { UNPAID_DAYS: 'unpaidDays', HOURS: 'hours', EXTRA_HOURS: 'extraHours', HOLIDAYS_WORKED: 'holidaysWorked', FREE_DAYS: 'freeDays' };
/** And an amount, where it is not that of a part or of arrears. */
const AMOUNTS: Partial<Record<HrPayInputKind, string>> = { INCOME_TAX: 'incomeTax', COURT_ORDER: 'courtOrder' };
/** What the history says of something typed, on the side `from` or `to`. */
function changesOf({ kind, amount, number, component, missedMonth, paidBy, consent }: Typed & { component: { code: string } | null }, side: 'from' | 'to'): HrChange[] {
  if (kind === 'HOLD') return [{ field: 'hold', [side]: 'yes' }];
  const values: [field: string, value: string | null | undefined][] = [
    ['component', component?.code],
    isNumberKind(kind) ? [FIELDS[kind], number!.toString()] : [AMOUNTS[kind] ?? 'amount', amount && money(amount)],
    ['missedMonth', missedMonth && monthText(missedMonth)], ['paidBy', paidBy], ['consent', consent],
  ];
  return values.flatMap(([field, value]) => (value ? [{ field, [side]: value }] : []));
}

const contentOf = ({ employeeId, month, kind, componentId, amount, number, missedMonth, paidBy, consent, reason }: Sent) =>
  JSON.stringify([employeeId, formatDay(month), kind, componentId, amount && money(amount), number?.toString() ?? null, missedMonth && monthText(missedMonth), paidBy, consent, reason]);

/** What HR types for the months of the new payroll. Nothing is written over: a row is taken out, and another one added. */
@Injectable()
export class PayInputsService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly audit: AuditService,
    private readonly hrOffice: HrOffice,
  ) {}

  /** The people of the run of HR, or with `ownerOnly` those of the Owner's own, whether these runs are made already or not. */
  async list(user: RequestUser, asked: string, ownerOnly = false): Promise<PayInputsDto> {
    if (ownerOnly) assertOwnersRuns(user);
    const companyId = requireCompanyId(user);
    const start = inputMonth(asked, await firstPayMonth(this.prisma, companyId), await companyToday(this.prisma, companyId));
    const month = monthOf(start);
    const rules = await this.hrOffice.rulesFor(user);
    const mayChange = holdsPermission(user.permissions ?? [], 'payroll:manage') && !user.apiKeyId && !user.supportSessionId;
    const [loaded, rows] = await Promise.all([
      loadMonth(this.prisma, companyId, start),
      this.prisma.hrPayInput.findMany({ where: { companyId, month: start, takenOutAt: null }, include: WITH_PART, orderBy: [{ enteredAt: 'asc' }, { id: 'asc' }] }),
    ]);
    const [rowsOf, nameOf, seesHolds] = [groupBy(rows, ({ employeeId }) => employeeId), await this.namesOf(rows), isOwnerOrHr(user)];
    const versions = new Map((loaded.attendance ? await this.prisma.hrPersonStatutory.findMany({ where: { companyId }, select: { employeeId: true, version: true } }) : []).map(({ employeeId, version }) => [employeeId, version]));
    return {
      month: asked,
      daysFrom: loaded.rules?.DAYS_FROM ?? null,
      people: loaded.people.filter((person) => isOwners(person.whose) === ownerOnly && !isPayHiddenFrom(user, person)).sort(byName).flatMap((person) => {
        const works = worksOf(person, loaded.parts, month, untimedIn(loaded, person, month));
        const { id, name, employeeCode } = person;
        const counts = new Set(person.inputs.map((input) => input.id));
        const inputs = (rowsOf.get(id) ?? []).filter((row) => counts.has(row.id)).map((row) => shown(row, nameOf(row.enteredById), seesHolds));
        if (!works && !inputs.length) return [];
        return [{
          employee: { id, name, employeeCode }, mayType: mayChange && !rules.isOwn(person), employedDays: works?.days ?? 0, takes: works ? numbersFor(works) : [],
          withoutExtras: works && !works.noExtras ? periodsWithoutExtras(person, month).map(({ first, last }) => ({ from: formatDay(first), to: formatDay(last) })) : [],
          inputs,
          missedPf: works ? missedPfOf(person, loaded) : [],
          closed: loaded.attendance && works ? closedDaysOf(person, loaded, month, loaded.attendance) : null,
          maternity: loaded.attendance && isOwnerOrHr(user) ? maternityOf(person, month, versions.get(id) ?? 0) : null,
        }];
      }),
    };
  }

  /** A number takes the place of the one that the page showed. The same key again writes nothing, and gets the same answer. */
  async add(user: RequestUser, dto: NewPayInputDto): Promise<PayInputDto> {
    const companyId = requireCompanyId(user);
    const rules = await this.hrOffice.rulesFor(user);
    const write = () => runSerializableTxWithRetry(this.prisma, async (tx) => {
      const { employeeId, kind, key, reason } = dto;
      const found = await lockEmployee(tx, companyId, employeeId);
      if (!found) throw new NotFoundException('Employee not found');
      const sent = sentOf(dto);
      // Before everything about the state: what is stored already is done.
      const before = await tx.hrPayInput.findUnique({ where: { companyId_key: { companyId, key } }, include: WITH_PART });
      if (before) {
        if (contentOf(before) !== contentOf(sent)) throw new ConflictException({ message: 'This was sent before with other content.', code: 'KEY_USED' });
        return { row: before, isNew: false, isOwn: false };
      }
      assertPayShown(user, found);
      rules.assertNotOwn(found);
      const firstMonth = await firstPayMonth(tx, companyId);
      const month = inputMonth(dto.month, firstMonth, await companyToday(tx, companyId));
      const loaded = await loadMonth(tx, companyId, month, { employeeId });
      const isOwn = await assertOpen(tx, user, companyId, month, loaded.people[0]);
      const part = checked(user, sent, loaded, firstMonth);
      if (kind === 'HOLD') await assertNotHeld(tx, companyId, sent, found.name);
      const old = isNumberKind(kind) ? await replacedNumber(tx, companyId, sent, dto.replaces ?? null) : null;
      const now = { enteredById: user.id, enteredAt: new Date() };
      if (old) await tx.hrPayInput.update({ where: { id: old.id }, data: { takenOutById: now.enteredById, takenOutAt: now.enteredAt } });
      const row = await tx.hrPayInput.create({ data: { ...sent, ...now, companyId, key }, include: WITH_PART });
      const added = changesOf({ ...sent, component: part }, 'to');
      await recordHrChange(tx, user, {
        action: 'PAY_INPUT_ADDED', employeeId, reason, ownerOnly: isOwn,
        changes: [{ field: 'month', to: dto.month }, ...(old ? [{ ...added[0], from: old.number!.toString() }] : added)],
      });
      return { row, isNew: true, isOwn };
    });
    // Somebody else was first in the same moment. The second time their row is seen, and the answer says so.
    const { row, isNew, isOwn } = await write().catch((error: unknown) => {
      if (isUniqueViolation(error)) return write();
      throw error;
    });
    if (isNew) await this.log(user, 'PAY_INPUT_ADDED', row, isOwn);
    return shown(row, (await this.namesOf([row]))(row.enteredById), isOwnerOrHr(user));
  }

  async takeOut(user: RequestUser, id: string): Promise<{ ok: true }> {
    const companyId = requireCompanyId(user);
    const rules = await this.hrOffice.rulesFor(user);
    const gone = await runSerializableTxWithRetry(this.prisma, async (tx) => {
      const asked = await tx.hrPayInput.findFirst({ where: { id, companyId }, select: { employeeId: true } });
      const person = asked && (await lockEmployee(tx, companyId, asked.employeeId));
      if (!person) throw new NotFoundException('This was not found. Load the page again.');
      assertPayShown(user, person);
      rules.assertNotOwn(person);
      const row = await tx.hrPayInput.findUniqueOrThrow({ where: { id }, include: WITH_PART });
      const { employeeId, month, kind } = row;
      if (row.takenOutAt) {
        // Done, as asked, unless somebody has typed another number in its place.
        const other = isNumberKind(kind) && (await tx.hrPayInput.findFirst({ where: { companyId, employeeId, month, kind, takenOutAt: null } }));
        if (other) throw await changedMeanwhile(tx, { changedById: other.enteredById, changedAt: other.enteredAt });
        return null;
      }
      const { people: [loaded] } = await loadMonth(tx, companyId, month, { employeeId });
      const isOwn = await assertOpen(tx, user, companyId, month, loaded);
      await tx.hrPayInput.update({ where: { id }, data: { takenOutById: user.id, takenOutAt: new Date() } });
      await recordHrChange(tx, user, { action: 'PAY_INPUT_TAKEN_OUT', employeeId, ownerOnly: isOwn, changes: [{ field: 'month', from: monthText(month) }, ...changesOf(row, 'from')] });
      return { row, isOwn };
    });
    if (gone) await this.log(user, 'PAY_INPUT_TAKEN_OUT', gone.row, gone.isOwn);
    return { ok: true };
  }

  private async namesOf(rows: { enteredById: string }[]): Promise<(id: string) => string> {
    const users = await this.prisma.user.findMany({ where: { id: { in: [...new Set(rows.map(({ enteredById }) => enteredById))] } }, select: { id: true, name: true } });
    const names = new Map(users.map(({ id, name }) => [id, name]));
    return (id) => names.get(id) ?? 'A former user';
  }

  /** Never a number or an amount: people without access to pay read this log. `isOwn`: it counts in the Owner's own run, so only the person is named. */
  private log(user: RequestUser, event: PayInputAction, { id, employeeId, kind, month }: HrPayInput, isOwn: boolean) {
    const action = event === 'PAY_INPUT_ADDED' ? AuditAction.CREATE : AuditAction.DELETE;
    const about = isOwn ? { entityId: employeeId, newValues: { event } } : { entityId: id, newValues: { event, kind, month: monthText(month) } };
    return this.audit.logTenant(user, { action, entityType: 'PAYROLL_INPUT', ...about });
  }
}

/** `seesHolds`: whether the reader may know why a salary is held. */
const shown = ({ id, kind, component, amount, number, missedMonth, paidBy, consent, reason, enteredAt }: WithPart, by: string, seesHolds: boolean): PayInputDto => ({
  id, kind, component: component && { id: component.id, name: component.name }, amount: amount && money(amount), number: number?.toString() ?? null,
  missedMonth: missedMonth && monthText(missedMonth), paidBy, consentReference: consent, reason: kind === 'HOLD' && !seesHolds ? null : reason, by, at: enteredAt.toISOString(),
});

function sentOf({ employeeId, month, kind, componentId, amount, number, missedMonth, paidBy, consentReference, reason }: NewPayInputDto): Sent {
  const none = { componentId: null, amount: null, number: null, missedMonth: null, paidBy: null, consent: null };
  const sent = { ...none, employeeId, month: monthStart(month), kind, reason };
  if (isNumberKind(kind)) return { ...sent, number: new Prisma.Decimal(number!) };
  if (kind === 'HOLD') return sent;
  if (kind === 'PF_MISSED') {
    if (paidBy === 'COMPANY' && consentReference) throw refused('consentReference', 'Leave this empty when the company pays.');
    return { ...sent, missedMonth: monthStart(missedMonth!), paidBy: paidBy!, consent: paidBy === 'EMPLOYEE' ? consentReference! : null };
  }
  return { ...sent, amount: new Prisma.Decimal(amount!), componentId: kind === 'EARNING' || kind === 'DEDUCTION' ? componentId! : null };
}

const isTyped = ({ inputs }: LoadedPerson, missedMonth: Date) => inputs.some((input) => input.missedMonth?.getTime() === missedMonth.getTime());

/** The months whose PF can be typed. */
const missedPfOf = (person: LoadedPerson, company: MonthCompany): MissedPfDto[] =>
  person.finished.flatMap(({ month }) => {
    const missing = isTyped(person, month) ? null : missingPf(person, company, month);
    return missing ? [{ month: monthText(month), employee: money(missing.employee), company: money(addUp([missing.employer, missing.pension, missing.insurance])) }] : [];
  });

/** Refuses PF of an earlier month that lacks none, or that is typed already. */
function assertPfMissing(person: LoadedPerson, company: MonthCompany, start: Date, missedMonth: Date) {
  if (missedMonth < monthsLater(start, -MONTHS_BACK)) throw refused('missedMonth', `Choose one of the last ${MONTHS_BACK} months.`);
  if (isTyped(person, missedMonth)) {
    throw new ConflictException({ message: `PF of ${monthInWords(missedMonth)} is typed for this month already. Take it out first.`, code: 'ALREADY_TYPED' });
  }
  if (!missingPf(person, company, missedMonth)) throw refused('missedMonth', `Nothing is missing for PF of ${monthInWords(missedMonth)}.`);
}

/** In place of what is typed: the days of somebody as they were closed. */
function closedDaysOf(person: MonthPerson, company: MonthCompany, month: PayMonth, rules: AttendanceRules): ClosedDaysDto {
  const employed = employedIn(person, month)!;
  return { ...closedSums(closedOf(person, company, month), employed, rules), openDays: openDaysIn(person, employed), untimedDays: untimedOf(person, month) };
}

/** Undefined: HR types the days of everybody. */
const untimedIn = ({ attendance }: Pick<LoadedMonth, 'attendance'>, person: MonthPerson, month: PayMonth) => (attendance ? untimedOf(person, month) : undefined);

/** Null: there is no maternity leave in the month. */
function maternityOf(person: MonthPerson, month: PayMonth, version: number): MaternityDto | null {
  const days = (person.closedDays ?? []).filter(({ date }) => date >= formatDay(month.start));
  return hasMaternity(days) ? { paidBy: maternityPaidBy(person, month), version } : null;
}

/**
 * The run that the month of the person belongs to counts with what was typed once it is past the draft. Others than the Owner first
 * hear what the run of HR says, as they would if there was no other. Answers whether it is the Owner's own run.
 */
async function assertOpen(tx: Tx, user: RequestUser, companyId: string, month: Date, { name, whose }: LoadedPerson): Promise<boolean> {
  const [isOwn, seesOwn] = [isOwners(whose), seesOwnersRuns(user)];
  const run = await tx.payrollRun.findFirst({
    where: { companyId, periodYear: month.getUTCFullYear(), periodMonth: month.getUTCMonth() + 1, type: 'MONTHLY', ownerOnly: isOwn && seesOwn }, select: { status: true },
  });
  if (run && run.status !== 'DRAFT') {
    throw new ConflictException({ message: `The run for ${monthInWords(month)} is no longer a draft, so nothing can be typed for it or taken out.`, code: 'RUN_NOT_DRAFT' });
  }
  if (isOwn && !seesOwn) throw notInRun(`The Owner has ${monthInWords(month)} of ${name}.`);
  return isOwn;
}

/** Refuses what does not fit the person, the month or the part. Answers the part. */
function checked(user: RequestUser, { month: start, kind, componentId, number, missedMonth }: Sent, loaded: LoadedMonth, firstMonth: Date | null): LoadedPart | null {
  const { parts, people: [person] } = loaded;
  const month = monthOf(start);
  const works = worksOf(person, parts, month, untimedIn(loaded, person, month));
  if (!works) throw notInRun(`${person.name} ${whyNotIn(person, month, isOwnerOrHr(user))} in ${monthInWords(start)}.`);
  if (isNumberKind(kind)) {
    const wrong = wrongNumber(kind, number!, works);
    if (wrong) throw refused(wrong.field, wrong.text);
    return null;
  }
  if (missedMonth) assertPfMissing(person, loaded, start, missedMonth);
  if (!componentId) return null;
  const part = parts.get(componentId);
  if (part?.type !== kind) throw refused('componentId', kind === 'DEDUCTION' ? 'Choose a deduction from the list.' : 'Choose an earning from the list.');
  if (!part.isActive) throw refused('componentId', `"${part.name}" is switched off; switch it on first`);
  lastDayOfOldPart(part, start, firstMonth);
  if (!part.kind) throw kindMissing(part);
  return part;
}

/** The index hr_pay_inputs_one_hold_key says the same. */
async function assertNotHeld(tx: Tx, companyId: string, { employeeId, month }: Sent, name: string) {
  if (!(await tx.hrPayInput.findFirst({ where: { companyId, employeeId, month, kind: 'HOLD', takenOutAt: null }, select: { id: true } }))) return;
  throw new ConflictException({ message: `The salary of ${name} for ${monthInWords(month)} is held already.`, code: 'ALREADY_HELD' });
}

/** The number whose place the new one takes: the one that counts, which has to be the one that the page showed. */
async function replacedNumber(tx: Tx, companyId: string, { employeeId, month, kind }: Sent, replaces: string | null): Promise<HrPayInput | null> {
  const rows = await tx.hrPayInput.findMany({ where: { companyId, employeeId, month, kind } });
  if (replaces && !rows.some(({ id }) => id === replaces)) throw refused('replaces', 'Load the page again.');
  const live = rows.find(({ takenOutAt }) => !takenOutAt) ?? null;
  if ((live?.id ?? null) === replaces) return live;
  const last = rows.map((row) => ({ changedById: row.takenOutById ?? row.enteredById, changedAt: row.takenOutAt ?? row.enteredAt })).sort((a, b) => b.changedAt.getTime() - a.changedAt.getTime())[0];
  throw await changedMeanwhile(tx, last);
}

/** Everything that still counts from a month on, when the start of the new payroll is taken back. No run is past the draft then, so the pay that is hidden is the Owner's. */
export async function takeOutInputs(tx: Tx, user: RequestUser, companyId: string, from: Date): Promise<void> {
  const where = { companyId, month: { gte: from }, takenOutAt: null };
  const rows = await tx.hrPayInput.findMany({ where, include: { ...WITH_PART, employee: { select: { payHiddenAt: true } } }, orderBy: [{ month: 'asc' }, { enteredAt: 'asc' }, { id: 'asc' }] });
  if (!rows.length) return;
  await tx.hrPayInput.updateMany({ where, data: { takenOutById: user.id, takenOutAt: new Date() } });
  await recordHrChanges(tx, user, {
    action: 'PAY_INPUT_TAKEN_OUT', reason: 'The start of the new payroll was taken back',
    people: [...groupBy(rows, ({ employeeId, month }) => `${employeeId} ${monthText(month)}`).values()].map((typed) => ({
      employeeId: typed[0].employeeId, ownerOnly: typed[0].employee.payHiddenAt !== null, changes: [{ field: 'month', from: monthText(typed[0].month) }, ...typed.flatMap((row) => changesOf(row, 'from'))],
    })),
  });
}
