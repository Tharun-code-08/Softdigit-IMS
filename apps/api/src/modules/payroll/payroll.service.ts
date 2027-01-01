import { randomUUID } from 'node:crypto';
import { BadRequestException, ConflictException, Injectable, NotFoundException } from '@nestjs/common';
import { AuditAction, type PayrollRun, PayrollRunStatus, PayType, Prisma, RoleName, type SalaryPartCalc } from '@prisma/client';
import { AuditService, type AuditLogParams } from '../audit/audit.service';
import { throwDuplicateRecordConflict } from '../../common/errors/duplicate-conflict';
import { assertPayShown, isPayHiddenFrom, PayHidden } from '../../common/auth/hidden-pay';
import { HrOffice, hrRefusal, type HrRules } from '../../common/auth/hr-office.service';
import { holdsPermission } from '../../common/auth/permission-catalog';
import { PrismaService } from '../../prisma/prisma.service';
import type { RequestUser } from '../../common/types/request-user';
import { requireCompanyId } from '../../common/utils/shop-scope';
import { runSerializableTxWithRetry } from '../../common/utils/serializable-tx';
import { businessDate } from '../../common/utils/business-date';
import { companyTimeZone, companyToday } from '../../common/utils/tenant-today';
import { PayrollBooks } from './books/payroll-books.service';
import type { ApproveRunDto } from './dto/approve-run.dto';
import { toCsv } from '../data-import/import-files';
import { againWhenTaken } from '../employees/employee-number';
import { changedFields, type HrChange, recordHrChange } from '../employees/hr-history';
import { earnedLeft, payOutLeave, takeBackPaidOut } from '../hr-leave/leave-paid-out';
import { lockLeave } from '../hr-leave/leave.loader';
import { assertSignedIn } from '../hr-setup/hr-attendance.guard';
import { BEHIND_AN_IMPORT } from '../hr-setup/hr-setup-changes';
import { refused } from '../hr-setup/refusals';
import { workingPeriod } from '../hr-setup/roster-day';
import type { CreateSalaryComponentDto } from './dto/create-salary-component.dto';
import type { PartKindDto } from './dto/part-kind.dto';
import type { UpdateSalaryComponentDto } from './dto/update-salary-component.dto';
import type { CreateStructureLineDto } from './dto/create-structure-line.dto';
import type { CreatePayrollRunDto } from './dto/create-payroll-run.dto';
import type { GeneratePayslipsResult } from './dto/generate-payslips.dto';
import type { PayRunDto } from './dto/pay-run.dto';
import type { PayslipLineDto } from './dto/payslip-line.dto';
import type { ReturnRunDto } from './dto/return-run.dto';
import type { ReviewRunDto } from './dto/review-run.dto';
import { ASKS_OUT_OF_DATE, calculateRun, countPeople, fullRun, KEEPS_PLACE, raiseOwnersPfAdmin, savePfAdmin } from './month/full-run';
import { addUp } from './month/finished';
import { type LoadedPerson, loadRun } from './month/month.loader';
import type { LineDetail } from './month/month-lines';
import { personRun } from './month/person-run';
import { inputMonth } from './month/typed-inputs';
import { payMonth, type PayMonth } from './month-pay';
import { assertKindFits, checkPay, checkPayEnd, getComponent, requireEmployee, type SentPay, WHOSE, writePay, writePayEnd } from './pay-line-changes';
import { endComponent, endedChanges, paySetChanges } from './pay-line-writes';
import { askOwner, endWaiting, onlyOwnerNow, waitsForOwner } from './changes/pay-changes';
import { pricedLines } from './pay-amounts';
import type { PaidState } from './payments/payment-lines';
import { assertNobodyPaid, dropPayments, makePayments, paidOfRuns } from './payments/payment-store';
import { formatDay, NOT_CORRECTED, parseDay, payLineState, type PayLineSpan } from './pay-lines';
import { FIRST_PAY_MONTH, methodOf, monthInWords, monthStart, monthText } from './pay-months';
import { maySendForReview } from './run/approval';
import { whyNotApproveNow } from './run/approval.loader';
import { assertNothingStandsOnIt, freezeRun, isHeldTwice, unfreezeRun } from './run/freeze';
import { hiddenSince, hideOldTotals } from './run/hidden-totals';
import { isThereFor, knownRun } from './run/known-run';
import { assertSameLastDay } from './run/leaver-day';
import { lockCharge, lockClosedDays, lockForReview, lockPeopleOf, lockRun } from './run/locks';
import { makeOtherRun } from './run/make-run';
import { aboutOther, deleteOtherDrafts } from './run/other-drafts';
import { loadRunPeople, shownDay } from './run/other.loader';
import { isOtherType, leaveChanged, type OtherType, whyNotDelete } from './run/other-runs';
import { assertOwnersRunTakes, leaveToOwner } from './run/owners-finished';
import { refusalOf } from './run/refusal';
import { loadDues } from './run/pay-day.loader';
import { type Asker, assertReady, changedSinceReview, checkRun, hasChangedSinceReview, outOfDate } from './run/run-check';
import type { RunCheckDto } from './run/run-check.dto';
import { assertOwnersRuns, seesOwnersRuns } from './run/whose-month';
import { assertGoesOn, assertSimpleRun, markInName, methodOfNewRun, RUN_OF_A_MONTH } from './run-method';
import { runsNotThere, runsOnlyOwnerSees } from './seen-pay';
import { groupBy, selectRunStaff, type NotCalculated, type RunStaff } from './run-staff';
import { addUpHidden, type HiddenInRun, withoutHidden } from './run-totals';
import { takeBackPayslips } from './payslips/payslip-versions';
import { endOldPart } from './setup/old-deductions';
import { changesPayOfAll, type MarkedPart, markSettings, partSettings, reducedSetting, taxMarks } from './setup/pay-parts';
import { payrollOff } from './setup/payroll-switch.guard';
import { assertPercentage, PERCENTAGES, percentOfIt, percentSettings } from './setup/percent-parts';
import { firstPayMonth } from './setup/setup.loader';
import { loadCoverFacts } from './statutory/cover-facts';
import { wholeMonth } from './statutory/wages';

type Tx = Prisma.TransactionClient;
type RunPeriod = { periodYear: number; periodMonth: number };

const componentSelect = {
  id: true, code: true, name: true, type: true, isStatutory: true, kind: true, wageGroup: true, calc: true, percentOfId: true, reducedForUnpaid: true, countsForPt: true, taxable: true, isActive: true,
} satisfies Prisma.SalaryComponentSelect;
/** With the marks as they count. */
const withMarks = <T extends MarkedPart>(component: T) => ({ ...component, ...taxMarks(component) });

const listedRunSelect = {
  id: true, periodYear: true, periodMonth: true, method: true, type: true, lastDay: true, ownerOnly: true, status: true,
  grossTotal: true, deductionsTotal: true, netTotal: true, employeeCount: true,
  reviewedAt: true, approvedAt: true, paidAt: true, paymentReference: true, paymentDate: true,
} satisfies Prisma.PayrollRunSelect;
type RunSums = 'grossTotal' | 'deductionsTotal' | 'netTotal';
type RunRow = Prisma.PayrollRunGetPayload<{ select: typeof listedRunSelect }>;
/**
 * `payDue`, `paid` and `hiddenSinceCount`: only of a run of the new payroll. Its sums, and the day and reference of its last payment, are
 * null while it holds pay that is hidden from the reader, of so many people. In the list of every kind each run says which one it is; in the other one only a run of the new payroll has `method`.
 */
export type ListedRun = Omit<RunRow, 'method' | 'type' | 'lastDay' | 'ownerOnly' | RunSums> & { [K in RunSums]: RunRow[K] | null } &
  Partial<Pick<RunRow, 'method' | 'type' | 'ownerOnly'>> & { lastDay?: string | null; people?: { id: string; name: string }[]; payDue?: string | null; paid?: PaidState; hiddenSinceCount?: number };
export type RunsAsked = { status?: PayrollRunStatus; types?: 'ALL' };

const structureLineSelect = {
  id: true,
  employeeId: true,
  componentId: true,
  unit: true,
  amount: true,
  payType: true,
  effectiveFrom: true,
  effectiveTo: true,
  endReason: true,
  reason: true,
  component: { select: { id: true, code: true, name: true, type: true, isStatutory: true, percentOf: { select: { name: true } } } },
} satisfies Prisma.EmployeeSalaryStructureLineSelect;

/**
 * The payslip lines Generate wrote. A line without a component counts as typed even if nothing marked it: Generate
 * always stores one, and the release before is_manual did not mark the lines people typed.
 */
const CALCULATED = { isManual: false, componentId: { not: null } } satisfies Prisma.PayslipLineWhereInput;
const isCalculated = (line: { isManual: boolean; componentId: string | null }) => !line.isManual && line.componentId !== null;

/** The part that another one is to be a percentage of. */
const percentBase = async (tx: Tx, companyId: string, id: string | null) => (id ? tx.salaryComponent.findFirst({ where: { id, companyId } }) : null);
/** What keeps a part as it is typed: percentages of it in the pay of people, and other parts that are a percentage of it. */
const percentUses = async (tx: Tx, companyId: string, id: string) => ({
  percentLines: await tx.employeeSalaryStructureLine.count({ where: { companyId, componentId: id, ...PERCENTAGES } }),
  asBase: await tx.salaryComponent.findMany({ where: { companyId, percentOfId: id }, orderBy: { name: 'asc' }, select: { id: true, name: true } }),
});
/** Before a part is switched off: a percentage of it would not be paid any more, and nobody would be told. */
async function assertNoPercentageOf(tx: Tx, companyId: string, id: string) {
  const where = { companyId, percentOfId: id, isActive: true };
  if (await tx.salaryComponent.findFirst({ where })) throw percentOfIt(await tx.salaryComponent.findMany({ where, orderBy: { name: 'asc' }, select: { id: true, name: true } }));
}
/** The lines that the new payroll pays: from its first month on. Before a start that can be the earliest one. */
const paidFrom = (firstMonth: Date | null) =>
  ({ AND: [NOT_CORRECTED, { OR: [{ effectiveTo: null }, { effectiveTo: { gte: firstMonth ?? monthStart(FIRST_PAY_MONTH) } }] }] }) satisfies Prisma.EmployeeSalaryStructureLineWhereInput;
const worksFrom = (firstMonth: Date | null) => ({ OR: [{ exitDate: null }, { exitDate: { gte: firstMonth ?? monthStart(FIRST_PAY_MONTH) } }] }) satisfies Prisma.EmployeeWhereInput;

/** Whether somebody who works here has the part in their pay. */
async function isInPay(tx: Tx, companyId: string, componentId: string): Promise<boolean> {
  const firstMonth = await firstPayMonth(tx, companyId);
  return (await tx.employeeSalaryStructureLine.findFirst({ where: { companyId, componentId, ...paidFrom(firstMonth), employee: worksFrom(firstMonth) }, select: { id: true } })) !== null;
}

/**
 * Before a part counts in another way on unpaid days, or for PF and ESI: that changes the pay of everybody who has it from the first
 * month on. Before a start that can be the earliest one. `isOtherGroup`: what is typed for a month counts by the group as well.
 */
async function assertMayChangePay(tx: Tx, user: RequestUser, rules: HrRules, { id, name, companyId }: { id: string; name: string; companyId: string }, firstMonth: Date | null, isOtherGroup: boolean) {
  const typed = isOtherGroup
    ? await tx.hrPayInput.findMany({ where: { companyId, componentId: id, takenOutAt: null, month: { gte: firstMonth ?? monthStart(FIRST_PAY_MONTH) } }, select: { employee: { select: WHOSE } } })
    : [];
  const lines = await tx.employeeSalaryStructureLine.findMany({ where: { companyId, componentId: id, ...paidFrom(firstMonth) }, select: { employee: { select: WHOSE } } });
  const whose = [...lines, ...typed].map(({ employee }) => employee);
  whose.forEach((employee) => rules.assertNotOwn(employee));
  if (whose.some((employee) => isPayHiddenFrom(user, employee))) throw new PayHidden(`"${name}" is in the pay of somebody whose pay only the Owner sees. Only the Owner can change this.`);
}
/** For the history, which names a part by its code. */
const percentFacts = (calc: SalaryPartCalc, base: { code: string } | null) => ({ calc, percentOf: base?.code });

/** Only what somebody chose: what a kind brings is said by the kind. */
const markChanges = (before: Partial<MarkedPart>, after: MarkedPart) => {
  const [was, is] = [taxMarks({ kind: before.kind ?? null, countsForPt: before.countsForPt ?? null, taxable: before.taxable ?? null }), taxMarks(after)];
  return (['countsForPt', 'taxable'] as const).filter((field) => (before[field] ?? null) !== (after[field] ?? null)).flatMap((field) => changedFields(was, is, [field]));
};

/** What of a sent part came with the new payroll. No and nothing are not the same. */
const cameWithIt = ({ kind, wageGroup, calc, percentOfId, reducedForUnpaid, countsForPt, taxable }: PartKindDto) =>
  [kind, wageGroup, calc, percentOfId, ...[reducedForUnpaid, countsForPt, taxable].map((choice) => choice !== undefined)];

const countOf = (count: number, one: string, many: string) => `${count} ${count === 1 ? one : many}`;

/** Adds CURRENT or UPCOMING and leaves out why a line ends, which only the pay rules need. */
function withState<T extends PayLineSpan>(line: T, today: Date) {
  const { endReason: _endReason, ...shown } = line;
  return { ...shown, state: payLineState(line, today) };
}

/**
 * Two people can ask for the same part at the same moment. Mostly the database answers with a conflict that is tried again
 * anyway, but it can also say that something waits already. The next attempt sees the change of the other one, and takes its place.
 */
const MOST_ATTEMPTS = 5;

/** Nothing can wait for many people at once. */
const onlyOwnerForAll = () => hrRefusal('OWNER_ONLY', 'Every change of pay waits for the Owner here, so only the Owner can end a part for everybody, or change how everybody who has it is paid.');

const STATUS_WORDS: Record<PayrollRunStatus, string> = {
  DRAFT: 'a draft',
  REVIEW: 'in review',
  APPROVED: 'approved',
  PAID: 'paid',
};

function runStatusConflict(message: string, status?: PayrollRunStatus): ConflictException {
  return new ConflictException({ message, code: 'RUN_STATUS_CHANGED', ...(status ? { details: { status } } : {}) });
}

function assertRunIs(run: { status: PayrollRunStatus }, needed: PayrollRunStatus, action: string) {
  if (run.status !== needed) {
    throw runStatusConflict(`${action} only while the run is ${STATUS_WORDS[needed]}. This run is ${STATUS_WORDS[run.status]}.`, run.status);
  }
}

/** Before a step of a run of the new payroll. */
function assertStepOpen(user: RequestUser, isOn: boolean) {
  assertSignedIn(user);
  assertGoesOn(isOn);
}

/** A draft cannot be deleted, so none is made that would stay empty. */
async function assertSomebodyIsOwners(tx: Tx, companyId: string, month: PayMonth) {
  const { people, ...company } = await loadRun(tx, companyId, { id: null, month: month.start, reviewedAt: null });
  const isIn = (person: LoadedPerson) => {
    const result = personRun(person, company, { id: null, month, ownerOnly: true });
    return !!result && ('problem' in result || result.slips.length > 0);
  };
  if (people.some(isIn)) return;
  throw new ConflictException({ message: `Nobody whose pay you hid is left for a run of ${monthInWords(month.start)}.`, code: 'NOBODY_HIDDEN' });
}

type Asked = { asker: Asker; isOn: boolean; hasLeave: boolean };

export type RunAction = 'generate' | 'review' | 'approve' | 'return' | 'pay';

/** What this person may do with a run now, so that the website offers nothing that would be refused. */
function runActions(user: RequestUser, rules: HrRules, status: PayrollRunStatus): RunAction[] {
  if (!holdsPermission(user.permissions ?? [], 'payroll:manage')) return [];
  switch (status) {
    case 'DRAFT':
      return ['generate', 'review'];
    case 'REVIEW':
      return rules.mayDoOwnerSteps ? ['approve', 'return'] : ['return'];
    case 'APPROVED':
      return rules.mayDoOwnerSteps ? ['return', 'pay'] : ['pay'];
    case 'PAID':
      return [];
  }
}

type PayslipLines = { componentId: string | null; name: string; type: string; amount: Prisma.Decimal }[];

/** Whether the stored payslips are what building them now would give, typed lines aside. */
function payslipsMatch(
  payslips: { employeeId: string; lines: (PayslipLines[number] & { isManual: boolean })[] }[],
  included: RunStaff['included'],
) {
  const describe = (lines: PayslipLines) =>
    lines.map((line) => JSON.stringify([line.componentId, line.name, line.type, line.amount.toFixed(2)])).sort().join('|');
  const stored = new Map(payslips.map((payslip) => [payslip.employeeId, describe(payslip.lines.filter(isCalculated))]));
  return stored.size === included.length && included.every(({ employee, lines }) => stored.get(employee.id) === describe(lines));
}

/** What the history says about a run at each step: its month and the total it had. */
export const runChanges = (run: RunPeriod, netTotal: Prisma.Decimal) => [
  { field: 'period', to: periodLabel(run) },
  { field: 'netTotal', to: netTotal.toFixed(2) },
];

/** The totals as Generate answers them. */
const inTexts = ({ grossTotal, deductionsTotal, netTotal, employeeCount }: HiddenInRun & { netTotal: Prisma.Decimal }) =>
  ({ grossTotal: grossTotal.toFixed(2), deductionsTotal: deductionsTotal.toFixed(2), netTotal: netTotal.toFixed(2), employeeCount });

const periodLabel = (run: RunPeriod) => `${run.periodYear}-${String(run.periodMonth).padStart(2, '0')}`;

function periodOf(year: number, month: number) {
  if (!Number.isInteger(year) || year < 2000 || year > 2100) throw new BadRequestException('The payroll year must be a four-digit year');
  if (!Number.isInteger(month) || month < 1 || month > 12) throw new BadRequestException('The payroll month must be 1-12');
  return { year, month };
}

@Injectable()
export class PayrollService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly audit: AuditService,
    private readonly hrOffice: HrOffice,
    private readonly books: PayrollBooks,
  ) {}

  // ── Components ────────────────────────────────────────────────────────────────

  /** `onlyOwner`: somebody has the part, so what changes the pay of everybody who has it is for the Owner. Only while changes of pay wait. */
  async listComponents(user: RequestUser) {
    const companyId = requireCompanyId(user);
    const components = (await this.prisma.salaryComponent.findMany({
      where: { companyId },
      orderBy: [{ type: 'asc' }, { name: 'asc' }],
      select: componentSelect,
    })).map(withMarks);
    if (!holdsPermission(user.permissions ?? [], 'payroll:manage') || (await waitsForOwner(this.prisma, this.hrOffice, user)) === 'COUNTS') return components;
    const firstMonth = await firstPayMonth(this.prisma, companyId);
    const paid = await this.prisma.employeeSalaryStructureLine.findMany({ where: { companyId, ...paidFrom(firstMonth), employee: worksFrom(firstMonth) }, distinct: ['componentId'], select: { componentId: true } });
    const inPay = new Set(paid.map(({ componentId }) => componentId));
    return components.map((component) => ({ ...component, onlyOwner: inPay.has(component.id) }));
  }

  async createComponent(user: RequestUser, dto: CreateSalaryComponentDto) {
    const companyId = requireCompanyId(user);
    const code = dto.code.trim().toUpperCase();
    const hasNewPayroll = await this.hasNewPayroll(companyId, ...cameWithIt(dto));
    const component = await runSerializableTxWithRetry(this.prisma, async (tx) => {
      const existing = await tx.salaryComponent.findFirst({
        where: { companyId, code },
        select: { id: true },
      });
      if (existing) {
        throwDuplicateRecordConflict(
          `A salary component coded "${code}" already exists.`,
          { recordId: existing.id, recordCode: code, entity: 'SalaryComponent', listPath: '/payroll' },
          { userId: user.id, shopId: user.shopId, companyId: user.companyId },
        );
      }
      const [name, type] = [dto.name.trim(), dto.type ?? 'EARNING'];
      const settings = partSettings({ name, type, kind: null, wageGroup: null }, dto);
      const percent = percentSettings({ calc: 'FIXED', percentOfId: null }, dto);
      const base = await percentBase(tx, companyId, percent.percentOfId);
      assertPercentage({ id: null, type, kind: settings.kind, calc: percent.calc }, base, { percentLines: 0, asBase: [] });
      const reducedForUnpaid = reducedSetting({ type, kind: settings.kind, reducedForUnpaid: true }, dto.reducedForUnpaid);
      const marks = markSettings({ type, kind: null, countsForPt: null, taxable: null }, settings.kind, dto);
      const added = await tx.salaryComponent.create({
        data: {
          companyId,
          code,
          name,
          type,
          ...settings,
          ...percent,
          reducedForUnpaid,
          ...marks,
          isStatutory: dto.isStatutory ?? false,
          createdById: user.id,
        },
        select: componentSelect,
      });
      if (hasNewPayroll) {
        const changes = [...changedFields<typeof added>({}, added, ['name', 'type', 'kind', 'wageGroup']), ...(base ? changedFields({}, percentFacts(added.calc, base), ['calc', 'percentOf']) : []), ...(reducedForUnpaid ? [] : [{ field: 'reducedForUnpaid', to: 'false' }]), ...markChanges({}, added)];
        await recordHrChange(tx, user, { action: 'PAY_PART_ADDED', changes: [{ field: 'component', to: code }, ...changes] });
      }
      return added;
    });
    await this.audit.logTenant(user, {
      action: AuditAction.CREATE,
      entityType: 'SALARY_COMPONENT',
      entityId: component.id,
      newValues: { code, name: component.name, type: component.type },
    });
    return withMarks(component);
  }

  /** Switching a component off needs the last day it is paid while anybody still has it. */
  async updateComponent(user: RequestUser, id: string, dto: UpdateSalaryComponentDto) {
    const companyId = requireCompanyId(user);
    if (dto.lastDay && dto.isActive !== false) {
      throw new BadRequestException('A last day is only used when you switch a component off');
    }
    await this.hasNewPayroll(companyId, ...cameWithIt(dto));
    const timeZone = await companyTimeZone(this.prisma, companyId);
    const rules = await this.hrOffice.rulesFor(user);
    const waits = await waitsForOwner(this.prisma, this.hrOffice, user);
    const { existing, updated } = await runSerializableTxWithRetry(this.prisma, async (tx) => {
      const existing = await getComponent(tx, companyId, id);
      const settings = partSettings(existing, dto);
      const percent = percentSettings(existing, dto);
      const base = await percentBase(tx, companyId, percent.percentOfId);
      const next = { id, type: existing.type, kind: settings.kind, calc: percent.calc };
      if (percent.calc !== existing.calc || base?.id !== existing.percentOf?.id) {
        assertPercentage(next, base, await percentUses(tx, companyId, id));
        // What waits was asked for with the part as it was, and a yes must not mean something else.
        await endWaiting(tx, { componentId: id }, user);
      } else if (dto.isActive && !existing.isActive) assertPercentage(next, base, { percentLines: 0, asBase: [] });
      const reducedForUnpaid = reducedSetting({ ...existing, kind: settings.kind }, dto.reducedForUnpaid);
      const marks = markSettings(existing, settings.kind, dto);
      const isOtherOnUnpaid = reducedForUnpaid !== existing.reducedForUnpaid;
      // How what is paid counts: for PF and ESI, or for professional tax.
      const isOtherGroup = settings.wageGroup !== existing.wageGroup || taxMarks({ kind: settings.kind, ...marks }).countsForPt !== taxMarks(existing).countsForPt;
      if (isOtherOnUnpaid || isOtherGroup) {
        const firstMonth = await firstPayMonth(tx, companyId);
        // Before a start the group is only being set up, and the payroll of before does not read it.
        if (isOtherOnUnpaid || firstMonth) await assertMayChangePay(tx, user, rules, existing, firstMonth, isOtherGroup);
      }
      const changesPay = changesPayOfAll(existing, { ...settings, ...percent, reducedForUnpaid, ...marks }) && (await isInPay(tx, companyId, id));
      if (changesPay && waits !== 'COUNTS') throw onlyOwnerForAll();
      if (dto.isActive === false) await assertNoPercentageOf(tx, companyId, id);
      if (dto.isActive === false && (dto.lastDay || existing.isActive)) {
        const lines = await tx.employeeSalaryStructureLine.findMany({
          where: { companyId, componentId: id, ...NOT_CORRECTED },
          select: { employeeId: true, effectiveFrom: true, effectiveTo: true, endReason: true, employee: { select: WHOSE } },
        });
        lines.forEach((line) => rules.assertNotOwn(line.employee));
        // Before the refusals below, which count people. A line that ended by then stays as it is.
        const last = dto.lastDay ? parseDay(dto.lastDay) : businessDate(new Date(), timeZone);
        if (lines.some((line) => isPayHiddenFrom(user, line.employee) && !(line.effectiveTo && line.effectiveTo <= last))) {
          throw new PayHidden(`"${existing.name}" is in the pay of somebody whose pay only the Owner sees. Only the Owner can switch it off.`);
        }
        const staffWith = (counts: (line: (typeof lines)[number]) => boolean) => new Set(lines.filter(counts).map((line) => line.employeeId)).size;
        if (dto.lastDay) {
          const lastDay = parseDay(dto.lastDay);
          const employeeCount = staffWith((line) => line.effectiveFrom > lastDay);
          if (employeeCount && dto.confirmLaterLines !== true) {
            throw new ConflictException({
              message: `${countOf(employeeCount, 'employee has', 'employees have')} "${existing.name}" from a day after ${dto.lastDay}. That pay will never be paid. Confirm to go on.`,
              code: 'LATER_PAY_LINES',
              details: { employeeCount },
            });
          }
          if (waits !== 'COUNTS') throw onlyOwnerForAll();
          await endComponent(tx, companyId, id, lastDay);
          await endWaiting(tx, { componentId: id }, user);
        } else {
          const today = businessDate(new Date(), timeZone);
          const employeeCount = staffWith((line) => payLineState(line, today) !== null);
          if (employeeCount) {
            throw new ConflictException({
              message: `"${existing.name}" is still in the pay of ${countOf(employeeCount, 'employee', 'employees')}. Choose the last day it is paid, then switch it off.`,
              code: 'COMPONENT_IN_USE',
              details: { employeeCount },
            });
          }
          // Nobody is paid it from today on, so this changes no pay. It is there for a mistake that is taken out later.
          await endComponent(tx, companyId, id, today);
        }
      }
      if (settings.kind === 'OLD_STATUTORY' && existing.kind !== 'OLD_STATUTORY') {
        const firstMonth = await firstPayMonth(tx, companyId);
        if (firstMonth) {
          if (waits !== 'COUNTS') throw onlyOwnerForAll();
          await endOldPart(tx, user, rules, existing, firstMonth);
          await endWaiting(tx, { componentId: id }, user);
        }
      }
      const updated = await tx.salaryComponent.update({
        where: { id },
        data: {
          name: dto.name?.trim(),
          ...settings,
          ...percent,
          reducedForUnpaid,
          ...marks,
          // The code is the component's identity; leave it alone so old payslips stay traceable.
          isStatutory: dto.isStatutory,
          isActive: dto.isActive,
        },
        select: componentSelect,
      });
      const changes = [
        ...changedFields<typeof updated>(existing, updated, ['name', 'kind', 'wageGroup', 'reducedForUnpaid', 'isStatutory', 'isActive']),
        ...changedFields(percentFacts(existing.calc, existing.percentOf), percentFacts(updated.calc, base), ['calc', 'percentOf']),
        ...markChanges(existing, updated),
      ];
      if (dto.lastDay) changes.push({ field: 'lastDay', to: dto.lastDay });
      if (changes.length) await recordHrChange(tx, user, { action: 'COMPONENT_CHANGED', changes: [{ field: 'component', to: existing.code }, ...changes], changesPay });
      return { existing, updated };
    });
    await this.auditStrict(user, {
      action: AuditAction.UPDATE,
      entityType: 'SALARY_COMPONENT',
      entityId: id,
      oldValues: { name: existing.name, isActive: existing.isActive },
      newValues: { name: updated.name, isActive: updated.isActive, ...(dto.lastDay ? { lastDay: dto.lastDay } : {}) },
    });
    return withMarks(updated);
  }

  /** Whether the company has the new payroll. Without it nothing is taken that came with it. */
  private async hasNewPayroll(companyId: string, ...cameWithIt: unknown[]): Promise<boolean> {
    const isOn = await this.hrOffice.has(companyId, 'hr-payroll');
    if (!isOn && cameWithIt.some(Boolean)) throw payrollOff();
    return isOn;
  }

  // ── Employee structures ───────────────────────────────────────────────────────

  /**
   * The employee's pay from today on: what is paid now first, then what is planned. A component that is no longer paid
   * comes last, with the line that ended last, so nobody takes it for one that was never set.
   */
  async getEmployeeStructure(user: RequestUser, employeeId: string) {
    const companyId = requireCompanyId(user);
    assertPayShown(user, await requireEmployee(this.prisma, companyId, employeeId));
    const today = await companyToday(this.prisma, companyId);
    const lines = await this.prisma.employeeSalaryStructureLine.findMany({
      where: { companyId, employeeId, ...NOT_CORRECTED },
      // A current line starts on or before today and an upcoming one after it, so this puts current lines first.
      orderBy: [{ effectiveFrom: 'asc' }, { id: 'asc' }],
      select: structureLineSelect,
    });
    const all = lines.map((line) => withState(line, today));
    const shown = all.filter((line) => line.state);
    const paid = new Set(shown.map((line) => line.componentId));
    // Oldest first, so the last one kept per component is the one that ended last.
    const ended = new Map(all.filter((line) => !paid.has(line.componentId)).map((line) => [line.componentId, { ...line, state: 'ENDED' as const }]));
    return [...shown, ...ended.values()];
  }

  /**
   * Sets a component's amount or percentage from a day on (today by default). Amounts are never edited: this stores what
   * was typed, and replayPayLines says what it does to the other lines.
   */
  async addStructureLine(user: RequestUser, employeeId: string, dto: CreateStructureLineDto) {
    const companyId = requireCompanyId(user);
    const timeZone = await companyTimeZone(this.prisma, companyId);
    const today = businessDate(new Date(), timeZone);
    const effectiveFrom = dto.effectiveFrom ? parseDay(dto.effectiveFrom) : today;
    const rules = await this.hrOffice.rulesFor(user);
    const hasNewPayroll = await this.hasNewPayroll(companyId, dto.unit, dto.reason);
    const waits = await waitsForOwner(this.prisma, this.hrOffice, user);
    const changer = { user, actor: user, rules, hasNewPayroll };
    const sent = { employeeId, componentId: dto.componentId, unit: dto.unit ?? 'AMOUNT', amount: new Prisma.Decimal(dto.amount), effectiveFrom, reason: dto.reason } satisfies SentPay;

    const line = await againWhenTaken(waits === 'WAITS' ? MOST_ATTEMPTS : 1, () => runSerializableTxWithRetry(this.prisma, async (tx) => {
      const checked = await checkPay(tx, changer, sent);
      if (waits === 'OWNER_ONLY') throw onlyOwnerNow();
      if (waits === 'WAITS') {
        const { component, payType, lastDay } = checked;
        const changes = paySetChanges(component, { ...sent, payType, lastDay });
        assertKindFits(component, checked.firstMonth, lastDay);
        await askOwner(tx, user, { kind: 'PAY_SET', employeeId, componentId: component.id, unit: sent.unit, amount: sent.amount, payType, day: effectiveFrom, reason: dto.reason ?? null, changes });
        return null;
      }
      const id = await writePay(tx, changer, sent, checked, timeZone);
      await endWaiting(tx, { employeeId, componentId: sent.componentId }, user);
      return tx.employeeSalaryStructureLine.findUniqueOrThrow({ where: { id }, select: structureLineSelect });
    }));
    if (!line) return { waits: true as const };

    // Amounts stay out of the audit log: people without access to pay can read it.
    await this.auditStrict(user, {
      action: AuditAction.UPDATE,
      entityType: 'EMPLOYEE_SALARY',
      entityId: employeeId,
      newValues: { change: 'SET', component: line.component.code, effectiveFrom: formatDay(effectiveFrom), lineId: line.id },
    });
    return withState(line, today);
  }

  /**
   * Takes a component off the employee's pay after `lastDay`. A last day before the start means the line was a mistake:
   * it is never paid, and the pay is again what it was without it.
   */
  async removeStructureLine(user: RequestUser, lineId: string, lastDay: string, reason?: string) {
    const companyId = requireCompanyId(user);
    const rules = await this.hrOffice.rulesFor(user);
    const hasNewPayroll = await this.hasNewPayroll(companyId, reason);
    const waits = await waitsForOwner(this.prisma, this.hrOffice, user);
    const changer = { user, actor: user, rules, hasNewPayroll };
    const sent = { lineId, lastDay: parseDay(lastDay), reason };
    const line = await againWhenTaken(waits === 'WAITS' ? MOST_ATTEMPTS : 1, () => runSerializableTxWithRetry(this.prisma, async (tx) => {
      const ending = await checkPayEnd(tx, changer, sent);
      const { employeeId, componentId } = ending;
      if (waits === 'OWNER_ONLY') throw onlyOwnerNow();
      if (waits === 'WAITS') {
        await askOwner(tx, user, { kind: 'PAY_END', employeeId, componentId, lineId, day: sent.lastDay, reason: reason ?? null, changes: endedChanges(ending, sent.lastDay).changes });
        return null;
      }
      await writePayEnd(tx, changer, sent, ending);
      await endWaiting(tx, { employeeId, componentId }, user);
      return tx.employeeSalaryStructureLine.findUniqueOrThrow({
        where: { id: lineId },
        select: {
          id: true, employeeId: true, effectiveFrom: true, effectiveTo: true, endReason: true, supersededAt: true,
          component: { select: { code: true } },
        },
      });
    }));
    if (!line) return { waits: true as const };
    const { component, ...removed } = line;
    await this.auditStrict(user, {
      action: AuditAction.UPDATE,
      entityType: 'EMPLOYEE_SALARY',
      entityId: line.employeeId,
      newValues: { change: line.endReason, component: component.code, lastDay, lineId },
    });
    return removed;
  }

  // ── Runs ──────────────────────────────────────────────────────────────────────

  /** Without `types` each month has at most one run, for the Owner too: pages find the run of a month in this list. With it the Owner also gets the own runs. */
  async listRuns(user: RequestUser, { status, types }: RunsAsked = {}) {
    const companyId = requireCompanyId(user);
    const which = types === 'ALL' ? (seesOwnersRuns(user) ? {} : { ownerOnly: false }) : RUN_OF_A_MONTH;
    const notThere = await runsNotThere(this.prisma, user, { companyId });
    const runs = await this.prisma.payrollRun.findMany({
      where: { companyId, ...which, ...(status ? { status } : {}), ...(notThere.size ? { id: { notIn: [...notThere] } } : {}) },
      orderBy: [{ periodYear: 'desc' }, { periodMonth: 'desc' }, { ownerOnly: 'asc' }, { createdAt: 'asc' }],
      // Ten years.
      take: types === 'ALL' ? 240 : 120,
      select: listedRunSelect,
    });
    const hidden = user.role === RoleName.OWNER ? new Map<string, HiddenInRun>() : await this.hiddenPayIn(this.prisma, companyId, runs.map(({ id }) => id));
    const full = runs.filter(({ method }) => method === 'FULL');
    const dueOf = await loadDues(this.prisma, companyId, full);
    const peopleOf = await loadRunPeople(this.prisma, companyId, runs.filter(({ type }) => type !== 'MONTHLY').map(({ id }) => id));
    const paidOf = await paidOfRuns(this.prisma, user, full);
    return runs.flatMap(({ method, type, lastDay, ownerOnly, ...run }): ListedRun | [] => {
      const people = peopleOf.get(run.id)?.filter((person) => !isPayHiddenFrom(user, person)).map(({ id, name }) => ({ id, name }));
      // Whoever may see nobody in it does not know of it.
      if (type !== 'MONTHLY' && !people?.length) return [];
      const ofHidden = hidden.get(run.id);
      const kind = types === 'ALL' ? { method, type, lastDay: shownDay(lastDay), ownerOnly, ...(people && { people }) } : {};
      if (method === 'SIMPLE') return { ...run, ...withoutHidden(run, ofHidden), ...kind };
      const due = dueOf({ ...run, type, lastDay });
      const shown = { ...run, method, ...kind, payDue: shownDay(due), paid: paidOf(run.id), hiddenSinceCount: ofHidden?.employeeCount ?? 0 };
      if (!ofHidden) return shown;
      return { ...shown, grossTotal: null, deductionsTotal: null, netTotal: null, paymentDate: null, paymentReference: null, employeeCount: run.employeeCount - ofHidden.employeeCount };
    });
  }

  /** The people who work here on this day without any pay set for it, by the check of a run. Paid per hour counts as set once there is an amount. */
  async withoutPayOn(user: RequestUser, day: Date): Promise<{ id: string; name: string }[]> {
    const companyId = requireCompanyId(user);
    if (methodOf(day, await firstPayMonth(this.prisma, companyId)) === 'FULL') {
      const { company, people } = await loadCoverFacts(this.prisma, companyId);
      return people
        .filter((person) => !isPayHiddenFrom(user, person) && workingPeriod(person, day, day) && !(person.notPaidFrom && person.notPaidFrom <= day))
        .filter(({ entries }) => wholeMonth(pricedLines(entries), company.parts, company.law, day) === 'NO_PAY')
        .map(({ id, name }) => ({ id, name }));
    }
    const oneDay = { start: day, end: day, days: 1 };
    const { employees, payLines } = await this.loadRunFacts(this.prisma, companyId, oneDay);
    // A run says HOURLY of everybody who is marked as paid per hour, with an amount or without. Here only their lines count.
    const shown = employees.filter((employee) => !isPayHiddenFrom(user, employee)).map((employee) => ({ ...employee, payType: PayType.MONTHLY }));
    const { notCalculated } = selectRunStaff(shown, payLines, oneDay);
    return notCalculated.filter(({ reason }) => reason === 'NO_PAY_LINES').map(({ employeeId, name }) => ({ id: employeeId, name }));
  }

  async getRun(user: RequestUser, id: string) {
    const companyId = requireCompanyId(user);
    // One of the new payroll reads its payslips itself, with other fields.
    const known = await this.prisma.payrollRun.findUnique({ where: { id }, select: { companyId: true, ownerOnly: true, method: true } });
    if (known?.companyId === companyId && isThereFor(user, known) && known.method === 'FULL') {
      await this.requireRun(this.prisma, user, id);
      return fullRun(this.prisma, user, id, { isOn: await this.hrOffice.has(companyId, 'hr-payroll'), rules: await this.hrOffice.rulesFor(user), books: this.books });
    }
    const found = await this.prisma.payrollRun.findUnique({
      where: { id },
      omit: { type: true, lastDay: true, key: true, rules: true, wageMethod: true, pfAdmin: true, entryNo: true, bookedOn: true, bookedPfAdmin: true, adminShopId: true },
      include: {
        payslips: {
          orderBy: { id: 'asc' },
          omit: { forYear: true, forMonth: true, holdsMonth: true, calcHash: true, shopDays: true, printed: true },
          include: {
            employee: { select: { id: true, name: true, employeeCode: true, payHiddenAt: true } },
            lines: { omit: { kind: true, source: true, inputId: true, owedId: true, wageGroup: true, countsForPt: true, taxable: true, month: true, detail: true }, orderBy: [{ type: 'asc' }, { id: 'asc' }] },
          },
        },
      },
    });
    if (!found || found.companyId !== companyId || !isThereFor(user, found)) throw new NotFoundException('Payroll run not found');
    const { method: _method, ownerOnly: _ownerOnly, ...run } = found;
    const now = await this.loadRunStaff(this.prisma, companyId, run);
    const visible = run.payslips.filter((payslip) => !isPayHiddenFrom(user, payslip.employee));
    const isWhole = visible.length === run.payslips.length;
    const actions = runActions(user, await this.hrOffice.rulesFor(user), run.status);
    const paidHere = new Set(visible.map((payslip) => payslip.employeeId));
    const mayBeNamed = ({ employeeId }: NotCalculated) => user.role === RoleName.OWNER || !now.ownerOnly.has(employeeId);
    const shown = {
      ...run,
      asksOutOfDate: ASKS_OUT_OF_DATE,
      ...(isWhole ? {} : withoutHidden(run, addUpHidden(run.payslips))),
      // A run that holds hidden pay goes on only with the Owner. Building it again takes that pay out.
      actions: isWhole ? actions : actions.filter((action) => action === 'generate'),
      /** People of this month whose pay only the Owner sees, and who are not in the payslips below. */
      ownerOnlyCount: [...now.ownerOnly].filter((employeeId) => !paidHere.has(employeeId)).length,
      payslips: visible.map(({ employee: { payHiddenAt: _payHiddenAt, ...employee }, ...payslip }) => ({
        ...payslip,
        employee,
        lines: payslip.lines.map((line) => ({ ...line, isManual: !isCalculated(line) })),
      })),
      // From review on: the people the payslips really leave out, whatever has changed since.
      notCalculated: ((run.notCalculated ?? []) as NotCalculated[]).filter(mayBeNamed),
    };
    if (run.status !== 'DRAFT' && run.status !== 'REVIEW') return { ...shown, payGaps: [], outOfDate: false };
    return {
      ...shown,
      notCalculated: run.status === 'DRAFT' ? now.notCalculated : shown.notCalculated,
      payGaps: now.payGaps,
      outOfDate: run.payslips.length > 0 && !payslipsMatch(run.payslips, now.included),
    };
  }

  /** The check of a run of the new payroll in draft or in review. Everything in it is of one moment, or two parts of it could be about other payslips. */
  async checkRun(user: RequestUser, id: string): Promise<RunCheckDto> {
    const companyId = requireCompanyId(user);
    const { asker } = await this.askFor(user, companyId);
    return this.prisma.$transaction(async (tx) => {
      const run = await this.requireRun(tx, user, id);
      if (run.method !== 'FULL') throw new ConflictException({ message: 'This run belongs to the payroll of before. It is checked on its own page.', code: 'RUN_IS_SIMPLE' });
      if (run.status !== 'DRAFT' && run.status !== 'REVIEW') throw runStatusConflict(`This run is ${STATUS_WORDS[run.status]}, so there is nothing to check any more.`, run.status);
      return checkRun(tx, asker, run);
    }, { isolationLevel: Prisma.TransactionIsolationLevel.RepeatableRead, timeout: 30_000 });
  }

  /**
   * The salaries of a paid run as a file, with the people and totals this person sees on the page. The lines in the
   * history and the log come first: without them, no file.
   */
  async exportRun(user: RequestUser, id: string): Promise<{ filename: string; content: Buffer }> {
    const run = await this.getRun(user, id);
    assertRunIs(run, 'PAID', 'Salaries can be exported');
    const period = periodLabel(run);
    const { payslips } = run;
    // Somebody can have several payslips in a run, and is paid once.
    const people = [...groupBy(payslips.map(({ employee, gross, deductions, net }) => ({ employee, amounts: [gross, deductions, net].map(String) })), ({ employee }) => employee.id).values()];
    const { ownerOnly, type, method } = await this.prisma.payrollRun.findUniqueOrThrow({ where: { id }, select: { ownerOnly: true, type: true, method: true } });
    // The Owner's file of a run of HR also has whoever was hidden since. Everybody else's leaves them out.
    const hasHidden = user.role === RoleName.OWNER && !ownerOnly && !!(await this.prisma.payslip.findFirst({ where: { runId: id, employee: { payHiddenAt: { not: null } } }, select: { id: true } }));
    await this.prisma.$transaction((tx) =>
      recordHrChange(tx, user, { action: 'RUN_EXPORTED', runId: id, ownerOnly, changes: [{ field: 'period', to: period }, { field: 'employeeCount', to: String(people.length) }] }),
    );
    // The audit log is read by others too, and for them there is no such run.
    if (await this.isThereForOthers(this.prisma, { id, ownerOnly, method })) await this.auditStrict(user, { action: AuditAction.EXPORT_REPORT, entityType: 'PAYROLL_RUN', entityId: id, newValues: { period, payslips: payslips.length } });
    const rows = people.map((slips) => {
      const [{ employee }] = slips;
      return [employee.employeeCode, employee.name, ...[0, 1, 2].map((at) => Number(addUp(slips.map(({ amounts }) => amounts[at])).toFixed(2)))];
    });
    const mark = ownerOnly || hasHidden ? [['This file holds pay that only the Owner sees. Do not pass it on.']] : [];
    return { filename: `payroll-${period}${markInName({ id, type, ownerOnly }, hasHidden)}.csv`, content: toCsv([...mark, ['Employee number', 'Name', 'Gross', 'Deductions', 'Net'], ...rows]) };
  }

  /** Opens a run for a month. One run per month per company, and one of the Owner's for the people whose pay is hidden, of which the others are told nothing. */
  async createRun(user: RequestUser, dto: CreatePayrollRunDto) {
    const companyId = requireCompanyId(user);
    if (dto.type) return this.createOtherRun(user, companyId, { ...dto, type: dto.type });
    const ownerOnly = dto.ownerOnly === true;
    if (ownerOnly) assertOwnersRuns(user);
    const { year, month } = periodOf(dto.periodYear!, dto.periodMonth!);
    const { start } = payMonth(year, month);
    const hasNewPayroll = await this.hrOffice.has(companyId, 'hr-payroll');
    const make = () => runSerializableTxWithRetry(this.prisma, async (tx) => {
      const firstMonth = await firstPayMonth(tx, companyId);
      const method = methodOfNewRun(start, firstMonth, hasNewPayroll);
      // The payroll of before has no run of the Owner's, so a month of it is refused here.
      if (method === 'FULL' || ownerOnly) {
        assertSignedIn(user);
        inputMonth(monthText(start), firstMonth, await companyToday(tx, companyId));
      }
      const existing = await tx.payrollRun.findFirst({
        where: { companyId, periodYear: year, periodMonth: month, ...RUN_OF_A_MONTH, ownerOnly },
        select: { id: true },
      });
      if (existing) {
        if ((await runsNotThere(tx, user, { id: existing.id })).size) throw hrRefusal('OWNER_ONLY', `Only the Owner goes on with the payroll of ${monthInWords(start)}.`);
        throwDuplicateRecordConflict(
          `${monthInWords(start)} already has a ${ownerOnly ? 'run of yours' : 'payroll run'}.`,
          { recordId: existing.id, entity: 'PayrollRun', listPath: '/payroll' },
          { userId: user.id, shopId: user.shopId, companyId: user.companyId },
        );
      }
      if (ownerOnly) await assertSomebodyIsOwners(tx, companyId, payMonth(year, month));
      return tx.payrollRun.create({
        data: {
          companyId,
          periodYear: year,
          periodMonth: month,
          method,
          ownerOnly,
          notes: dto.notes ?? null,
          createdById: user.id,
        },
        select: { id: true, periodYear: true, periodMonth: true, status: true },
      });
    });
    // Made twice at once: the second time the run of the first one is there, and the answer names it.
    const run = await make().catch((error: unknown) => {
      if (error instanceof Prisma.PrismaClientKnownRequestError && error.code === 'P2002') return make();
      throw error;
    });
    // Whoever reads the audit log sees every line of it, so a run of the Owner's has none at any step. Its history is for the Owner alone.
    if (!ownerOnly) {
      await this.audit.logTenant(user, {
        action: AuditAction.CREATE,
        entityType: 'PAYROLL_RUN',
        entityId: run.id,
        newValues: { period: periodLabel(run) },
      });
    }
    return run;
  }

  /** A leaver run for the last pay of one person, or an extra run for some people beside the monthly one. Nobody is added to it later. */
  private async createOtherRun(user: RequestUser, companyId: string, { type, periodYear, periodMonth, employeeIds = [], ownerOnly, key, notes }: CreatePayrollRunDto & { type: OtherType }) {
    assertSignedIn(user);
    if (!key) throw refused('key', 'Load the page again.');
    const month = type === 'EXTRA' ? this.monthAsked(periodYear, periodMonth) : null;
    const [rules, isOn] = [await this.hrOffice.rulesFor(user), await this.hrOffice.has(companyId, 'hr-payroll')];
    const make = () => runSerializableTxWithRetry(this.prisma, (tx) => makeOtherRun(tx, user, rules, companyId, { type, month, employeeIds, ownerOnly: ownerOnly === true, key, notes: notes ?? null }, isOn));
    // The same request twice at once: the second time the run of the first one is there.
    const { run, isNew } = await make().catch((error: unknown) => {
      if (error instanceof Prisma.PrismaClientKnownRequestError && error.code === 'P2002') return make();
      throw error;
    });
    const { ownerOnly: isOwners, ...made } = run;
    if (isNew && !isOwners) await this.audit.logTenant(user, { action: AuditAction.CREATE, entityType: 'PAYROLL_RUN', entityId: run.id, newValues: { period: periodLabel(run), type } });
    return made;
  }

  private monthAsked(year?: number, month?: number): Date {
    if (!year || !month) throw refused('month', 'Choose a month.');
    return payMonth(year, month).start;
  }

  /** Deletes the draft of a leaver or an extra run, with everything that was typed for it. */
  async deleteRun(user: RequestUser, runId: string): Promise<{ ok: true }> {
    const companyId = requireCompanyId(user);
    assertSignedIn(user);
    const rules = await this.hrOffice.rulesFor(user);
    const { run, isTold } = await runSerializableTxWithRetry(this.prisma, async (tx) => {
      const asked = await this.requireRun(tx, user, runId);
      if (isOtherType(asked.type)) await lockPeopleOf(tx, asked);
      await lockRun(tx, asked);
      const run = await this.requireRun(tx, user, runId);
      await this.assertNoHiddenPay(tx, user, run);
      const why = whyNotDelete(run);
      if (why) throw refusalOf(why);
      const isTold = await this.isThereForOthers(tx, run);
      if (run.type === 'LEAVER') for (const person of (await loadRunPeople(tx, companyId, [runId])).get(runId) ?? []) rules.assertNotOwn(person);
      await deleteOtherDrafts(tx, user, companyId, [runId]);
      return { run, isTold };
    });
    if (isTold) await this.audit.logTenant(user, { action: AuditAction.DELETE, entityType: 'PAYROLL_RUN', entityId: runId, oldValues: { period: periodLabel(run), type: run.type } });
    return { ok: true };
  }

  /**
   * Builds the payslips of a draft from the pay of everyone employed in the month. Lines typed by hand stay; a payslip
   * of someone who no longer belongs in the run is deleted.
   */
  async generate(user: RequestUser, runId: string): Promise<GeneratePayslipsResult> {
    const companyId = requireCompanyId(user);
    const hasNewPayroll = await this.hrOffice.has(companyId, 'hr-payroll');
    const { ownerOnly: isOwners, ...result } = await runSerializableTxWithRetry(this.prisma, async (tx) => {
      // Whoever calculates the same run in this moment waits here, and does not write payslips beside these.
      await lockRun(tx, { id: runId, companyId });
      const run = await this.requireRun(tx, user, runId);
      assertRunIs(run, 'DRAFT', 'Payslips can be built');
      if (run.method === 'FULL') {
        assertStepOpen(user, hasNewPayroll);
        const { built, goneHidden } = await calculateRun(tx, user, run);
        // Nobody else ever saw a total of a run of the Owner's.
        if (!run.ownerOnly) await hideOldTotals(tx, companyId, goneHidden);
        return { ownerOnly: run.ownerOnly, ...built, ...inTexts(await this.recalculateTotals(tx, companyId, runId)) };
      }
      const { included, notCalculated, payGaps, ownerOnly } = await this.loadRunStaff(tx, companyId, run);

      const existing = await tx.payslip.findMany({
        where: { runId },
        select: {
          id: true,
          employeeId: true,
          employee: { select: { name: true, employeeCode: true, payHiddenAt: true } },
          _count: { select: { lines: { where: { NOT: CALCULATED } } } },
        },
      });
      const includedIds = new Set(included.map(({ employee }) => employee.id));
      const gone = existing.filter((payslip) => !includedIds.has(payslip.employeeId));
      if (gone.length) await tx.payslip.deleteMany({ where: { id: { in: gone.map((payslip) => payslip.id) } } });
      await hideOldTotals(tx, companyId, gone.filter(({ employee }) => employee.payHiddenAt));
      await tx.payslipLine.deleteMany({ where: { payslip: { runId }, ...CALCULATED } });

      const payslipIds = new Map(existing.map((payslip) => [payslip.employeeId, payslip.id]));
      const added = included
        .filter(({ employee }) => !payslipIds.has(employee.id))
        .map(({ employee }) => ({ id: randomUUID(), runId, companyId, employeeId: employee.id, forYear: run.periodYear, forMonth: run.periodMonth }));
      for (const payslip of added) payslipIds.set(payslip.employeeId, payslip.id);
      if (added.length) await tx.payslip.createMany({ data: added });
      const lines = included.flatMap(({ employee, lines }) =>
        lines.map((line) => ({ ...line, payslipId: payslipIds.get(employee.id)! })),
      );
      if (lines.length) await tx.payslipLine.createMany({ data: lines });

      const totals = await this.recalculateTotals(tx, companyId, runId);
      return {
        ownerOnly: false,
        created: included.length,
        removed: gone.map(({ employeeId, employee: { name, employeeCode }, _count }) => ({ employeeId, name, employeeCode, manualLines: _count.lines })),
        notCalculated,
        payGaps,
        ownerOnlyCount: ownerOnly.size,
        ...inTexts(totals),
      };
    });

    if (!isOwners) {
      await this.audit.logTenant(user, {
        action: AuditAction.UPDATE,
        entityType: 'PAYROLL_RUN_GENERATED',
        entityId: runId,
        newValues: { payslips: result.created, removed: result.removed.length, notCalculated: result.notCalculated.length },
      });
    }
    return result;
  }

  /** Adds a line typed by hand to a draft's payslip: an active component, or a free name. */
  async addPayslipLine(user: RequestUser, payslipId: string, dto: PayslipLineDto) {
    const companyId = requireCompanyId(user);
    if (dto.amount <= 0) throw new BadRequestException('The line amount must be positive');
    const typedName = dto.name?.trim();
    if (!dto.componentId && !typedName) throw new BadRequestException('Choose a pay component or type a name for the line');
    const rules = await this.hrOffice.rulesFor(user);
    const line = await runSerializableTxWithRetry(this.prisma, async (tx) => {
      const payslip = await tx.payslip.findUnique({
        where: { id: payslipId },
        select: { companyId: true, runId: true, employeeId: true, employee: { select: WHOSE }, run: { select: { status: true, method: true, ownerOnly: true } } },
      });
      if (!payslip || payslip.companyId !== companyId || !isThereFor(user, payslip.run)) throw new NotFoundException('Payslip not found');
      assertSimpleRun(payslip.run, 'LINES');
      assertPayShown(user, payslip.employee);
      rules.assertNotOwn(payslip.employee);
      assertRunIs(payslip.run, 'DRAFT', 'Payslips can be changed');
      const component = dto.componentId ? await getComponent(tx, companyId, dto.componentId) : null;
      if (component && !component.isActive) {
        throw new BadRequestException(`"${component.name}" is switched off; switch it on first`);
      }
      const created = await tx.payslipLine.create({
        data: {
          payslipId,
          componentId: component?.id ?? null,
          name: component?.name ?? typedName!,
          type: component?.type ?? dto.type ?? 'DEDUCTION',
          amount: new Prisma.Decimal(dto.amount),
          isManual: true,
        },
        select: { id: true, componentId: true, name: true, type: true, amount: true, isManual: true },
      });
      await this.recalculateTotals(tx, companyId, payslip.runId);
      await recordHrChange(tx, user, {
        action: 'PAYSLIP_LINE_ADDED', employeeId: payslip.employeeId, runId: payslip.runId, ownerOnly: false, changes: [{ field: created.name, to: `${created.type} ${created.amount.toFixed(2)}` }],
      });
      return created;
    });
    await this.audit.logTenant(user, {
      action: AuditAction.UPDATE,
      entityType: 'PAYSLIP_Line',
      entityId: payslipId,
      newValues: { change: 'ADDED', name: line.name, type: line.type, lineId: line.id },
    });
    return line;
  }

  /** Removes a line typed by hand. Calculated lines follow the employee's pay, so they change there. */
  async removePayslipLine(user: RequestUser, lineId: string) {
    const companyId = requireCompanyId(user);
    const rules = await this.hrOffice.rulesFor(user);
    const removed = await runSerializableTxWithRetry(this.prisma, async (tx) => {
      const line = await tx.payslipLine.findUnique({
        where: { id: lineId },
        select: {
          name: true, type: true, amount: true, isManual: true, componentId: true, payslipId: true,
          payslip: { select: { companyId: true, runId: true, employeeId: true, employee: { select: WHOSE }, run: { select: { status: true, method: true, ownerOnly: true } } } },
        },
      });
      if (!line || line.payslip.companyId !== companyId || !isThereFor(user, line.payslip.run)) throw new NotFoundException('Payslip line not found');
      assertSimpleRun(line.payslip.run, 'LINES');
      assertPayShown(user, line.payslip.employee);
      rules.assertNotOwn(line.payslip.employee);
      assertRunIs(line.payslip.run, 'DRAFT', 'Payslips can be changed');
      if (isCalculated(line)) {
        throw new BadRequestException("This line comes from the employee's pay. Change the pay, then build the payslips again.");
      }
      await tx.payslipLine.delete({ where: { id: lineId } });
      await this.recalculateTotals(tx, companyId, line.payslip.runId);
      const { runId, employeeId } = line.payslip;
      await recordHrChange(tx, user, {
        action: 'PAYSLIP_LINE_REMOVED', employeeId, runId, ownerOnly: false, changes: [{ field: line.name, from: `${line.type} ${line.amount.toFixed(2)}` }],
      });
      return line;
    });
    await this.audit.logTenant(user, {
      action: AuditAction.UPDATE,
      entityType: 'PAYSLIP_Line',
      entityId: removed.payslipId,
      oldValues: { change: 'REMOVED', name: removed.name, type: removed.type, lineId },
    });
    return { removed: true };
  }

  /** DRAFT → REVIEW: freezes the numbers for the approver's eyes. */
  async review(user: RequestUser, runId: string, dto: ReviewRunDto = {}) {
    const companyId = requireCompanyId(user);
    const asked = await this.askFor(user, companyId);
    const { run, notCalculated, updated } = await runSerializableTxWithRetry(this.prisma, async (tx) => {
      const run = await this.requireRun(tx, user, runId);
      if (run.method === 'FULL') return { run, notCalculated: [], updated: await this.reviewFull(tx, run, dto, asked) };
      assertRunIs(run, 'DRAFT', 'A run can be sent for review');
      const totals = await this.recalculateTotals(tx, companyId, runId);
      if (totals.employeeCount === 0) throw new BadRequestException('Generate the payslips first: this run has none yet');
      const { included, notCalculated } = await this.loadRunStaff(tx, companyId, run);
      const payslips = await tx.payslip.findMany({
        where: { runId },
        select: { employeeId: true, lines: { select: { componentId: true, name: true, isManual: true, type: true, amount: true } } },
      });
      if (!payslipsMatch(payslips, included)) {
        throw new ConflictException({
          message: 'Staff or their pay changed after these payslips were built. Build the payslips again, then send the run for review.',
          code: 'RUN_OUT_OF_DATE',
        });
      }
      // By name, not with one yes for all: somebody may have been added since the list was shown.
      const confirmed = new Set(dto.confirmedEmployeeIds);
      if (notCalculated.some(({ employeeId }) => !confirmed.has(employeeId))) {
        throw new ConflictException({
          message: `${countOf(notCalculated.length, 'person is', 'people are')} not in this run. Check the list, then confirm to go on.`,
          code: 'STAFF_NOT_CALCULATED',
          details: { notCalculated },
        });
      }
      await this.moveRun(tx, companyId, runId, 'DRAFT', { status: 'REVIEW', reviewedById: user.id, reviewedAt: new Date(), notCalculated });
      const updated = await tx.payrollRun.findUniqueOrThrow({
        where: { id: runId },
        select: { id: true, status: true, reviewedById: true, netTotal: true, employeeCount: true },
      });
      await recordHrChange(tx, user, { action: 'RUN_REVIEW', runId, ownerOnly: run.ownerOnly, changes: runChanges(run, updated.netTotal) });
      return { run, notCalculated, updated };
    });
    if (!run.ownerOnly) {
      await this.audit.logTenant(user, {
        action: AuditAction.UPDATE,
        entityType: 'PAYROLL_RUN_REVIEW',
        entityId: runId,
        newValues: { period: periodLabel(run), payslips: updated.employeeCount, notCalculated: notCalculated.length },
      });
    }
    return updated;
  }

  /** The same for a run of the new payroll, by whoever has seen all of its check. */
  private async reviewFull(tx: Tx, run: PayrollRun, dto: ReviewRunDto, { asker, isOn, hasLeave }: Asked) {
    const { id: runId, companyId } = run;
    const { user, rules } = asker;
    assertStepOpen(user, isOn);
    if (!maySendForReview(user, rules)) throw hrRefusal('PEOPLE_READ_ONLY', 'Only the Owner or HR can send this run for review.');
    await lockClosedDays(tx, run);
    await lockPeopleOf(tx, run);
    await lockRun(tx, run);
    assertRunIs(run, 'DRAFT', 'A run can be sent for review');
    const payslips = await tx.payslip.findMany({ where: { runId }, select: { employeeId: true } });
    await lockForReview(tx, run, payslips.map(({ employeeId }) => employeeId));
    const { now, points } = await assertReady(tx, asker, run, dto);
    await freezeRun(tx, run, now, hasLeave).catch((error: unknown) => {
      // Two runs that both have a month are mostly told apart by the check, which reads again. The database says it when they came at once.
      throw isHeldTwice(error) ? outOfDate() : error;
    });
    await this.books.freezeShopDays(tx, run);
    // As the approval does, so that nothing else is approved than what the review shows.
    await savePfAdmin(tx, run);
    await this.moveRun(tx, companyId, runId, 'DRAFT', { status: 'REVIEW', reviewedById: user.id, reviewedAt: new Date(), notCalculated: Prisma.DbNull });
    await recordHrChange(tx, user, { action: 'RUN_REVIEW', runId, ownerOnly: run.ownerOnly, changes: [...runChanges(run, run.netTotal), { field: 'pointsConfirmed', to: String(points) }] });
    return tx.payrollRun.findUniqueOrThrow({ where: { id: runId }, select: { id: true, status: true, reviewedById: true, netTotal: true, employeeCount: true } });
  }

  /** REVIEW → APPROVED: an approver signs off the total they were shown. */
  async approve(user: RequestUser, runId: string, dto: ApproveRunDto) {
    const companyId = requireCompanyId(user);
    const rules = await this.hrOffice.rulesFor(user);
    const [isOn, hasLeave] = [await this.hrOffice.has(companyId, 'hr-payroll'), await this.hrOffice.has(companyId, 'hr-leave')];
    const { run, updated } = await this.stepOf(runId, async (tx) => {
      let run = await this.requireRun(tx, user, runId);
      const isFull = run.method === 'FULL';
      if (isFull) {
        assertStepOpen(user, isOn);
        run = await this.lockStep(tx, user, run);
      } else rules.assertOwnerStep('Only the Owner can approve a payroll run.');
      await this.assertNoHiddenPay(tx, user, run);
      assertRunIs(run, 'REVIEW', 'A run can be approved');
      if (isFull) {
        const payslips = await tx.payslip.findMany({ where: { runId }, select: { employeeId: true } });
        const why = await whyNotApproveNow(tx, user, companyId, payslips.map(({ employeeId }) => employeeId));
        if (why) throw hrRefusal('OWNER_ONLY', why);
      }
      // One person prepares and another approves: the total can be the same while the split between people is not.
      const isShown = dto.reviewedAt ? Date.parse(dto.reviewedAt) === run.reviewedAt?.getTime() : !isFull && !rules.isOn;
      const { netTotal } = await this.addUpRun(tx, runId);
      if (netTotal.eq(run.netTotal) && !isShown) {
        throw new ConflictException({
          message: 'This run was sent for review again since you opened it. Open it again and check it.',
          code: 'RUN_TOTAL_CHANGED',
          details: { netTotal: netTotal.toFixed(2) },
        });
      }
      if (!netTotal.eq(run.netTotal) || !netTotal.eq(dto.expectedNetTotal)) {
        throw new ConflictException({
          message: netTotal.eq(run.netTotal)
            ? 'The total of this run has changed since you opened it. Open it again and check it.'
            : 'The payslips no longer add up to the total of this run. Send it back to draft and build the payslips again.',
          code: 'RUN_TOTAL_CHANGED',
          details: { netTotal: netTotal.toFixed(2) },
        });
      }
      // Looked at before the unused leave goes off the balance, and said after what a yes does not help with.
      const isOutOfDate = isFull ? await hasChangedSinceReview(tx, user, run) : await this.oldRunHasChanged(tx, companyId, run);
      if (run.type === 'LEAVER') await assertSameLastDay(tx, run);
      if (run.type === 'LEAVER' && hasLeave) await this.payOutLeaveOf(tx, user, run);
      if (isOutOfDate && !dto.knowsOutOfDate) throw changedSinceReview(isFull ? 'calculate again' : 'build the payslips again');
      if (isFull) {
        await lockCharge(tx, companyId);
        await savePfAdmin(tx, run);
      }
      if (isFull && !seesOwnersRuns(user)) await leaveToOwner(tx, user, run);
      await this.moveRun(tx, companyId, runId, 'REVIEW', { status: 'APPROVED', approvedById: user.id, approvedAt: new Date() });
      if (isFull) await makePayments(tx, user, run);
      if (isFull && !run.ownerOnly) await raiseOwnersPfAdmin(tx, run);
      // With the admin charge of now, and once there are payments.
      const bookedOn = isFull ? await this.books.book(tx, user, await tx.payrollRun.findUniqueOrThrow({ where: { id: runId } }), dto.knowsBooks ?? false) : null;
      const updated = await tx.payrollRun.findUniqueOrThrow({
        where: { id: runId },
        select: { id: true, status: true, approvedById: true, netTotal: true },
      });
      await recordHrChange(tx, user, { action: 'RUN_APPROVED', runId, ownerOnly: run.ownerOnly, changes: [...runChanges(run, netTotal), ...(isOutOfDate ? [{ field: 'outOfDate', to: 'true' }] : []), ...(bookedOn ? [{ field: 'bookedOn', to: formatDay(bookedOn) }] : [])] });
      return { run, updated };
    });
    if (!run.ownerOnly) {
      await this.auditStrict(user, {
        action: AuditAction.APPROVE,
        entityType: 'PAYROLL_RUN',
        entityId: runId,
        newValues: { period: periodLabel(run) },
      });
    }
    return updated;
  }

  /** REVIEW or APPROVED → DRAFT, with a reason. A paid run never goes back, and one of the new payroll not once somebody was paid from it. */
  async returnToDraft(user: RequestUser, runId: string, dto: ReturnRunDto) {
    const companyId = requireCompanyId(user);
    const rules = await this.hrOffice.rulesFor(user);
    const isOn = await this.hrOffice.has(companyId, 'hr-payroll');
    const { run, updated, isTold } = await this.stepOf(runId, async (tx) => {
      let run = await this.requireRun(tx, user, runId);
      const isFull = run.method === 'FULL';
      if (isFull) {
        assertStepOpen(user, isOn);
        run = await this.lockStep(tx, user, run);
      }
      await this.assertNoHiddenPay(tx, user, run);
      // As it was: a draft is there again.
      const isTold = await this.isThereForOthers(tx, run);
      if (run.status === 'PAID') throw runStatusConflict('This run is paid, so it can no longer go back to draft.', run.status);
      if (run.status === 'DRAFT') throw runStatusConflict('This run is already a draft.', run.status);
      // Somebody has approved it, or sent it for review again, since the page was opened.
      if (isFull && dto.status && dto.status !== run.status) throw runStatusConflict(`This run is ${STATUS_WORDS[run.status]} now. Open it again.`, run.status);
      if (run.status === 'APPROVED' && (isFull ? user.role !== RoleName.OWNER : !rules.mayDoOwnerSteps)) throw hrRefusal('OWNER_ONLY', 'Only the Owner can send back a run that is approved.');
      let notPaidBy: HrChange[] = [];
      if (isFull) {
        // Before what somebody could put right, which would not help then.
        if (run.status === 'APPROVED') await assertNobodyPaid(tx, runId);
        if (!run.ownerOnly && run.type === 'MONTHLY') await assertOwnersRunTakes(tx, run);
        await assertNothingStandsOnIt(tx, user, run);
        if (run.status === 'APPROVED') notPaidBy = await dropPayments(tx, user, run, dto.notPaidBy ?? []);
        if (run.type === 'LEAVER') await takeBackPaidOut(tx, user, { companyId, employeeId: await this.leaverOf(tx, run), lastDay: run.lastDay!, runId, ownerOnly: run.ownerOnly });
        await unfreezeRun(tx, run);
      }
      await this.moveRun(tx, companyId, runId, run.status, {
        status: 'DRAFT',
        reviewedById: null,
        reviewedAt: null,
        approvedById: null,
        approvedAt: null,
        notCalculated: Prisma.DbNull,
        returnedById: user.id,
        returnedAt: new Date(),
        returnReason: dto.reason,
        ...(isFull && this.books.sentBack(run)),
      });
      if (isFull) await this.books.unbook(tx, user, run);
      // What was given out of it does not count any more.
      if (run.method === 'FULL') await takeBackPayslips(tx, user, run);
      await recordHrChange(tx, user, { action: 'RUN_RETURNED', runId, ownerOnly: run.ownerOnly, changes: [...runChanges(run, run.netTotal), { field: 'status', from: run.status, to: 'DRAFT' }, ...(run.bookedOn ? [{ field: 'bookedOn', from: formatDay(run.bookedOn) }] : []), ...notPaidBy], reason: dto.reason });
      const updated = await tx.payrollRun.findUniqueOrThrow({
        where: { id: runId },
        select: { id: true, status: true, returnedById: true, returnedAt: true, returnReason: true },
      });
      return { run, updated, isTold };
    });
    if (isTold) {
      await this.auditStrict(user, {
        action: AuditAction.UPDATE,
        entityType: 'PAYROLL_RUN_RETURNED',
        entityId: runId,
        oldValues: { status: run.status },
        newValues: { status: updated.status, period: periodLabel(run), reason: dto.reason },
      });
    }
    return updated;
  }

  /** APPROVED → PAID: the money has left the bank. Closes the run. One of the new payroll is paid person by person (payments/). */
  async pay(user: RequestUser, runId: string, dto: PayRunDto) {
    const companyId = requireCompanyId(user);
    const paymentReference = dto.paymentReference.trim();
    if (!paymentReference) throw new BadRequestException('Enter the payment reference (bank transaction or batch number)');
    const paymentDate = parseDay(dto.paymentDate);
    if (paymentDate > (await companyToday(this.prisma, companyId))) {
      throw new BadRequestException('The payment date cannot be after today');
    }
    const updated = await runSerializableTxWithRetry(this.prisma, async (tx) => {
      const run = await this.requireRun(tx, user, runId);
      assertSimpleRun(run, 'PAY');
      const { netTotal } = run;
      await this.assertNoHiddenPay(tx, user, run);
      assertRunIs(run, 'APPROVED', 'A run can be marked paid');
      if (!netTotal.eq(dto.expectedNetTotal)) {
        throw new ConflictException({
          message: 'The total of this run has changed since you opened it. Open it again and compare it with what you paid.',
          code: 'RUN_TOTAL_CHANGED',
          details: { netTotal: netTotal.toFixed(2) },
        });
      }
      await this.moveRun(tx, companyId, runId, 'APPROVED', {
        status: 'PAID', paidById: user.id, paidAt: new Date(), paymentReference, paymentDate,
      });
      await recordHrChange(tx, user, {
        action: 'RUN_PAID',
        runId,
        ownerOnly: run.ownerOnly,
        changes: [...runChanges(run, netTotal), { field: 'paymentReference', to: paymentReference }, { field: 'paymentDate', to: dto.paymentDate }],
      });
      return tx.payrollRun.findUniqueOrThrow({
        where: { id: runId },
        select: { id: true, status: true, paidAt: true, paymentReference: true, paymentDate: true, netTotal: true },
      });
    });
    await this.auditStrict(user, {
      action: AuditAction.UPDATE,
      entityType: 'PAYROLL_RUN_PAID',
      entityId: runId,
      newValues: { paymentReference, paymentDate: dto.paymentDate },
    });
    return updated;
  }

  /** Pay and sign-off changes must leave a trace: unlike logTenant, a failed write is reported, not only logged. */
  private auditStrict(user: RequestUser, entry: Omit<AuditLogParams, 'companyId' | 'userId'>) {
    return this.audit.logRequired({ ...entry, companyId: requireCompanyId(user), userId: user.id });
  }

  /** What the check and the review of a run of the new payroll ask about somebody and the company. The switches are read outside a transaction. */
  private async askFor(user: RequestUser, companyId: string): Promise<Asked> {
    const [rules, isOn, hasAttendance, hasLeave, hasMonthClose] = await Promise.all([
      this.hrOffice.rulesFor(user), this.hrOffice.has(companyId, 'hr-payroll'), this.hrOffice.has(companyId, 'hr-attendance'), this.hrOffice.has(companyId, 'hr-leave'),
      this.hrOffice.has(companyId, 'hr-month-close'),
    ]);
    return { asker: { user, rules, hasAttendance, hasMonthClose, books: this.books }, isOn, hasLeave };
  }

  /** The run without its payslips, once it is one of the company that this person may know of. Before every other refusal, or that one would tell of it. */
  async requireRun(db: Tx, user: RequestUser, runId: string) {
    return knownRun(db, user, runId);
  }

  /**
   * The transaction of an approval or of sending back. For a leaver run it is no serializable one: days of leave are written behind the lock of leave, and a
   * serializable one would go on reading the balance from before it waited. All its reads come after its locks.
   */
  private async stepOf<T>(runId: string, work: (tx: Tx) => Promise<T>): Promise<T> {
    const run = await this.prisma.payrollRun.findUnique({ where: { id: runId }, select: { type: true } });
    return run?.type === 'LEAVER' ? this.prisma.$transaction(work, BEHIND_AN_IMPORT) : runSerializableTxWithRetry(this.prisma, work);
  }

  /** The locks of such a step, and the run as it is behind them. */
  private async lockStep(tx: Tx, user: RequestUser, run: PayrollRun): Promise<PayrollRun> {
    const { id, companyId, type } = run;
    if (!isOtherType(type)) {
      await lockRun(tx, run);
      return run;
    }
    await lockPeopleOf(tx, run, type === 'LEAVER' ? (ids) => lockLeave(tx, companyId, ids) : undefined);
    await lockRun(tx, run);
    return this.requireRun(tx, user, id);
  }

  /** As hasChangedSinceReview, for a run of the payroll of before. */
  private async oldRunHasChanged(tx: Tx, companyId: string, run: RunPeriod & { id: string }): Promise<boolean> {
    const payslips = await tx.payslip.findMany({
      where: { runId: run.id },
      select: { employeeId: true, lines: { select: { componentId: true, name: true, isManual: true, type: true, amount: true } } },
    });
    return payslips.length > 0 && !payslipsMatch(payslips, (await this.loadRunStaff(tx, companyId, run)).included);
  }

  private async leaverOf(tx: Tx, { id: runId, companyId }: Pick<PayrollRun, 'id' | 'companyId'>): Promise<string> {
    return (await tx.hrRunPerson.findFirstOrThrow({ where: { runId, companyId }, select: { employeeId: true } })).employeeId;
  }

  /** With the approval of a leaver run its unused days go off the balance. They can have become less since the review. */
  private async payOutLeaveOf(tx: Tx, user: RequestUser, run: PayrollRun): Promise<void> {
    const { id: runId, companyId, ownerOnly } = run;
    // By what the payslip pays, and not by what is typed.
    const paid = await tx.payslipLine.findFirst({ where: { payslip: { companyId, runId }, kind: 'LEAVE_PAID_OUT' }, select: { detail: true, payslip: { select: { employeeId: true } } } });
    const who = paid && { companyId, employeeId: paid.payslip.employeeId, lastDay: run.lastDay! };
    const earned = who && (await earnedLeft(tx, who));
    if (!who || !earned) return;
    const days = new Prisma.Decimal((paid.detail as Extract<LineDetail, { of: 'LEAVE' }>).days);
    if (days.gt(earned.left)) throw refusalOf(leaveChanged(new Prisma.Decimal(earned.left), days));
    await payOutLeave(tx, user, { ...who, runId, ownerOnly }, earned, days.toNumber());
  }

  /** Whether anybody but the Owner may know of a run, so that the audit log, which others read, has a line about it. */
  private async isThereForOthers(db: Tx, { id, ownerOnly, method }: Pick<PayrollRun, 'id' | 'ownerOnly' | 'method'>): Promise<boolean> {
    return !ownerOnly && !(method === 'FULL' && (await runsOnlyOwnerSees(db, { id })).size);
  }

  /** Changes a run only if it still has the status the caller saw, so two people cannot both do it. */
  async moveRun(
    tx: Tx,
    companyId: string,
    runId: string,
    from: PayrollRunStatus,
    data: Prisma.PayrollRunUncheckedUpdateManyInput,
  ) {
    const { count } = await tx.payrollRun.updateMany({ where: { id: runId, companyId, status: from }, data });
    if (count !== 1) throw runStatusConflict('Someone else has just changed this run. Open it again.');
  }

  /** Who the run's month pays and who it leaves out, from two grouped reads. */
  private async loadRunStaff(db: Tx, companyId: string, run: RunPeriod) {
    const month = payMonth(run.periodYear, run.periodMonth);
    const { employees, payLines } = await this.loadRunFacts(db, companyId, month);
    // Hidden people are in no run, the Owner's view included: the Owner pays them outside payroll. Taken out here, so
    // their names are not among the people left out either; only how many there are is told.
    const staff = selectRunStaff(employees.filter(({ payHiddenAt }) => !payHiddenAt), payLines, month);
    const hidden = selectRunStaff(employees.filter(({ payHiddenAt }) => payHiddenAt), payLines, month);
    const ownerOnly = new Set([...hidden.included.map(({ employee }) => employee.id), ...hidden.notCalculated.map(({ employeeId }) => employeeId)]);
    return { ...staff, ownerOnly };
  }

  /** Everybody who can belong in a run of these days, and every pay line that can count in it. */
  private async loadRunFacts(db: Tx, companyId: string, month: PayMonth) {
    const employees = await db.employee.findMany({
      where: {
        companyId,
        AND: [
          { OR: [{ joiningDate: null }, { joiningDate: { lte: month.end } }] },
          // At work with a last day in the past: selectRunStaff reports them, so they must not be missing here.
          { OR: [{ exitDate: null }, { exitDate: { gte: month.start } }, { isActive: true, status: 'ACTIVE' }] },
        ],
      },
      orderBy: { employeeCode: 'asc' },
      select: { id: true, name: true, employeeCode: true, status: true, isActive: true, payType: true, joiningDate: true, exitDate: true, payHiddenAt: true },
    });
    const payLines = await db.employeeSalaryStructureLine.findMany({
      where: {
        companyId,
        effectiveFrom: { lte: month.end },
        AND: [NOT_CORRECTED, { OR: [{ effectiveTo: null }, { effectiveTo: { gte: month.start } }] }],
      },
      orderBy: [{ componentId: 'asc' }, { effectiveFrom: 'asc' }],
      select: {
        employeeId: true, componentId: true, amount: true, payType: true, effectiveFrom: true, effectiveTo: true, endReason: true,
        component: { select: { name: true, type: true } },
      },
    });
    return { employees, payLines };
  }

  /** What hidden people have in these runs. Only a run from before the mark, or built by an older server, holds any. */
  private async hiddenPayIn(db: Tx, companyId: string, runIds: string[]): Promise<Map<string, HiddenInRun>> {
    const payslips = await db.payslip.findMany({
      where: { companyId, runId: { in: runIds }, employee: { payHiddenAt: { not: null } } },
      select: { runId: true, employeeId: true, employee: { select: { payHiddenAt: true } }, lines: { select: { type: true, amount: true } } },
    });
    return new Map([...groupBy(payslips, ({ runId }) => runId)].map(([runId, ofRun]) => [runId, addUpHidden(ofRun)]));
  }

  /** For a step of a run: refuses it to everybody but the Owner while the run holds hidden pay, before any total is told. */
  private async assertNoHiddenPay(tx: Tx, user: RequestUser, run: { id: string; companyId: string }): Promise<void> {
    if (user.role === RoleName.OWNER) return;
    if ((await this.hiddenPayIn(tx, run.companyId, [run.id])).size) throw new PayHidden('This run holds pay that only the Owner sees. Only the Owner can go on with it.');
  }

  /**
   * When hidden pay leaves a run, or somebody's pay is hidden: a moment later than every total in the history, whatever the
   * clocks of two servers say. Others no longer see the totals from before it, as those may hold the pay. They never saw one of a
   * run of the Owner's, and the time of its lines would tell them of it.
   */
  async hiddenSince(tx: Tx, companyId: string): Promise<Date> {
    return hiddenSince(tx, companyId);
  }

  /** Deletes drafts with everything typed into them, when the new payroll starts or its start is taken back. No other run goes. */
  async deleteDrafts(tx: Tx, user: RequestUser, which: Prisma.PayrollRunWhereInput) {
    const companyId = requireCompanyId(user);
    const drafts = await tx.payrollRun.findMany({
      where: { ...which, companyId, status: 'DRAFT' },
      orderBy: [{ periodYear: 'asc' }, { periodMonth: 'asc' }],
      select: { id: true, type: true, lastDay: true, periodYear: true, periodMonth: true, ownerOnly: true, people: { take: 1, select: { employeeId: true } }, payslips: { where: { employee: { payHiddenAt: { not: null } } }, select: { employeeId: true } } },
    });
    // Somebody may have the file still and upload it, so the page has to go on warning of it. The database keeps such a run too.
    if (await tx.hrPaymentFile.findFirst({ where: { runId: { in: drafts.map(({ id }) => id) } }, select: { id: true } })) {
      throw new ConflictException({ message: 'A bank file was made for one of these runs, so they have to stay.', code: 'RUN_HAS_FILES' });
    }
    await hideOldTotals(tx, companyId, drafts.filter(({ ownerOnly }) => !ownerOnly).flatMap(({ payslips }) => payslips));
    // The payslips first: a line keeps the input that it came from.
    await tx.payslip.deleteMany({ where: { runId: { in: drafts.map(({ id }) => id) } } });
    await tx.payrollRun.deleteMany({ where: { id: { in: drafts.map(({ id }) => id) } } });
    for (const run of drafts) {
      const { type, ownerOnly } = run;
      await recordHrChange(tx, user, { action: 'RUN_DELETED', runId: run.id, ownerOnly, ...(type === 'LEAVER' && { employeeId: run.people[0]?.employeeId }), changes: type === 'LEAVER' || type === 'EXTRA' ? aboutOther(run) : [{ field: 'period', to: periodLabel(run) }] });
    }
  }

  /**
   * Before somebody's pay is hidden: out of every draft of HR's, with the lines typed for them. A run in review or approved is
   * finished first, or its total would change under the person who approves or pays it. One of the new payroll that is approved
   * keeps the payslip, and others no longer see any total of it.
   */
  async takeOutOfDrafts(tx: Tx, user: RequestUser, companyId: string, employeeId: string) {
    const payslips = await tx.payslip.findMany({
      where: { companyId, employeeId, run: { ownerOnly: false, OR: [{ status: { in: ['DRAFT', 'REVIEW'] } }, { status: 'APPROVED', method: 'SIMPLE' }] } },
      select: { id: true, runId: true, run: { select: { type: true, periodYear: true, periodMonth: true, ownerOnly: true, status: true, method: true, wageMethod: true } }, _count: { select: { lines: { where: { source: null, NOT: CALCULATED } } } } },
    });
    // Once for each run: somebody can have several payslips in one.
    const ofRuns = [...groupBy(payslips, ({ runId }) => runId).values()];
    const open = ofRuns.map(([payslip]) => payslip).filter(({ run }) => run.status !== 'DRAFT');
    const periods = open.map(({ run }) => periodLabel(run)).sort();
    if (periods.length) {
      const [runs, them] = periods.length === 1 ? ['a run that is', 'it'] : ['runs that are', 'them'];
      const [state, orElse] = open.every(({ run }) => run.method === 'FULL') ? ['in review', `approve ${them}`] : ['not finished', 'finish the payment'];
      throw new ConflictException({
        message: `This person is in ${runs} ${state}: ${periods.join(', ')}. Send ${them} back to draft or ${orElse} first.`,
        code: 'RUN_NOT_FINISHED',
        details: { periods, runs: open.map(({ runId, run }) => ({ id: runId, month: periodLabel(run), type: run.type })).sort((a, b) => a.month.localeCompare(b.month) || a.id.localeCompare(b.id)) },
      });
    }
    await tx.payslip.deleteMany({ where: { id: { in: payslips.map(({ id }) => id) } } });
    const deleted = await this.takeOutOfOthers(tx, user, companyId, employeeId);
    for (const [{ runId, run }] of ofRuns) {
      if (deleted.has(runId)) continue;
      await this.recalculateTotals(tx, companyId, runId);
      // The charge would go on holding the pay that is gone. Only a run that was calculated with PF has one.
      if (run.wageMethod) await savePfAdmin(tx, { ...run, id: runId, companyId });
    }
    return ofRuns.map((ofRun) => ({ runId: ofRun[0].runId, period: periodLabel(ofRun[0].run), manualLines: ofRun.reduce((all, { _count }) => all + _count.lines, 0) }));
  }

  /** Out of the drafts of HR's beside the monthly ones, also of those that nobody has calculated. One without people goes. Answers which ones went. */
  private async takeOutOfOthers(tx: Tx, user: RequestUser, companyId: string, employeeId: string): Promise<Set<string>> {
    const drafts = await tx.payrollRun.findMany({ where: { companyId, type: { not: 'MONTHLY' }, ownerOnly: false, status: 'DRAFT', people: { some: { employeeId } } }, orderBy: { id: 'asc' }, select: { id: true, _count: { select: { people: true } } } });
    const alone = drafts.filter(({ _count }) => _count.people === 1).map(({ id }) => id);
    const others = drafts.filter(({ id }) => !alone.includes(id)).map(({ id }) => id);
    await tx.hrPayInput.deleteMany({ where: { companyId, employeeId, runId: { in: others } } });
    await tx.hrRunPerson.deleteMany({ where: { companyId, employeeId, runId: { in: others } } });
    await deleteOtherDrafts(tx, user, companyId, alone);
    return new Set(alone);
  }

  /** The run's totals, added up from the payslip lines themselves. */
  private async addUpRun(tx: Tx, runId: string) {
    const sums = await tx.payslipLine.groupBy({ by: ['type'], where: { payslip: { runId } }, _sum: { amount: true } });
    const sumOf = (type: 'EARNING' | 'DEDUCTION') => sums.find((sum) => sum.type === type)?._sum.amount ?? new Prisma.Decimal(0);
    const grossTotal = sumOf('EARNING');
    const deductionsTotal = sumOf('DEDUCTION');
    return { grossTotal, deductionsTotal, netTotal: grossTotal.minus(deductionsTotal) };
  }

  /**
   * Works out every payslip of a draft and the run's totals from the payslip lines, and stores them. Only through `tx`:
   * the base client is another connection, which cannot see lines this transaction has not saved yet.
   */
  private async recalculateTotals(tx: Tx, companyId: string, runId: string) {
    await tx.$executeRaw`
      UPDATE payslips p
      SET gross = sums.gross, deductions = sums.deductions, net = sums.gross - sums.deductions
      FROM (
        SELECT ps.id,
               COALESCE(SUM(l.amount) FILTER (WHERE l.type = 'EARNING'), 0) AS gross,
               COALESCE(SUM(l.amount) FILTER (WHERE l.type = 'DEDUCTION'), 0) AS deductions
        FROM payslips ps
        LEFT JOIN payslip_lines l ON l.payslip_id = ps.id
        WHERE ps.run_id = ${runId}::uuid
        GROUP BY ps.id
      ) sums
      WHERE p.id = sums.id`;
    const people = await tx.payslip.findMany({ where: { runId, NOT: KEEPS_PLACE }, select: { employeeId: true } });
    const totals = { ...(await this.addUpRun(tx, runId)), employeeCount: countPeople(people) };
    await this.moveRun(tx, companyId, runId, 'DRAFT', totals);
    return totals;
  }
}
