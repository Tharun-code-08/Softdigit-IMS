import { randomUUID } from 'node:crypto';
import { ConflictException } from '@nestjs/common';
import { type Payslip, type PayrollRunStatus, Prisma, RoleName } from '@prisma/client';
import { isPayHiddenFrom } from '../../../common/auth/hidden-pay';
import { type HrRules, isOwnerOrHr } from '../../../common/auth/hr-office.service';
import { holdsPermission } from '../../../common/auth/permission-catalog';
import type { RequestUser } from '../../../common/types/request-user';
import { loadLawValues } from '../../hr-settings/law-values';
import { payMonth } from '../month-pay';
import { dayBefore } from '../pay-lines';
import { monthInWords, monthText } from '../pay-months';
import { hasMoneyMoved, paidOfRuns } from '../payments/payment-store';
import { releasesOf } from '../payslips/release-state';
import { maySendForReview } from '../run/approval';
import { whyNotApproveNow } from '../run/approval.loader';
import { causesOf, netOf, type SlipLine } from '../run/compare';
import { forMonthOf, linesOfMonthBefore, newestHeld } from '../run/held';
import { warningBeforeStep } from '../run/owners-finished';
import { loadRunPeople, shownDay } from '../run/other.loader';
import { loadDues } from '../run/pay-day.loader';
import type { Printed } from '../run/printed';
import { seesOwnersRuns } from '../run/whose-month';
import { adminChargeOf } from '../statutory/contributions';
import { money } from '../statutory/pay-view';
import type { PayrollBooks } from '../books/payroll-books.service';
import { companyPart, countedWages, statutoryRow } from './company-part';
import { addUp } from './finished';
import { inOrder } from './line-order';
import { type LineDetail, type ShownDetail, WAGE_METHOD } from './month-lines';
import { calculationOf, isSameAsNow, monthNow, type MonthNow, monthOfRun, openPerson, type RunNow, type RunOf, slipKey, storedKey } from './month-now';
import { type ShownNote, shownNotes } from './month-notes';

type Tx = Prisma.TransactionClient;

/**
 * A payslip without lines keeps the place of somebody in the Owner's own draft, until it is calculated again or while something about
 * them has to be put right: only the draft that holds them can still take the month. It is no payslip to anybody.
 */
export const KEEPS_PLACE = { run: { method: 'FULL' }, lines: { none: {} } } satisfies Prisma.PayslipWhereInput;

/**
 * Builds the payslips of a draft of the new payroll from the pay and from what is typed for its month. Every line is written
 * again; a payslip that stays keeps its id. Of the totals only the admin charge is worked out here. `goneHidden`: whose payslip went
 * although their pay is hidden.
 */
export async function calculateRun(tx: Tx, user: RequestUser, run: RunNow) {
  const { id: runId, companyId } = run;
  const { month, rules, included, left, payGaps, ownerOnlyCount } = await monthNow(tx, user, run);
  if (!rules) {
    throw new ConflictException({ message: 'Nobody has chosen yet where the days of a month come from. Choose it on Pay setup first.', code: 'DAYS_FROM' });
  }

  const existing = await tx.payslip.findMany({ where: { runId }, select: { id: true, employeeId: true, forYear: true, forMonth: true, employee: { select: { name: true, employeeCode: true, payHiddenAt: true } } } });
  const payslipIds = new Map(existing.map((payslip) => [storedKey(payslip), payslip.id]));
  const keyOf = ({ person, month: of }: Pick<MonthNow['included'][number], 'person' | 'month'>) => slipKey(person.id, of);
  // The place is that of the month of the run.
  // Only a monthly run of the Owner's keeps places.
  const placeKept = (run.type === 'MONTHLY' ? left : []).map(({ person }) => ({ person, month: month.start })).filter((one) => one.person.whose.isLastWay && payslipIds.has(keyOf(one)));
  const stays = new Set([...included, ...placeKept].map(keyOf));
  const gone = existing.filter((payslip) => !stays.has(storedKey(payslip)));
  // What belongs to a payslip goes with it.
  await tx.payslip.deleteMany({ where: { id: { in: gone.map(({ id }) => id) } } });
  await tx.payslipLine.deleteMany({ where: { payslip: { runId } } });
  await tx.payslipStatutory.deleteMany({ where: { companyId, payslip: { runId } } });
  await tx.payslip.updateMany({ where: { id: { in: placeKept.map((one) => payslipIds.get(keyOf(one))!) } }, data: { calcHash: null } });

  const added = included.filter((slip) => !payslipIds.has(keyOf(slip))).map(({ person, month: of }) => ({ id: randomUUID(), runId, companyId, employeeId: person.id, ...forMonthOf(of) }));
  for (const payslip of added) payslipIds.set(storedKey(payslip), payslip.id);
  const idOf = (slip: MonthNow['included'][number]) => payslipIds.get(keyOf(slip))!;
  await tx.payslip.createMany({ data: added });
  await tx.payslipLine.createMany({
    data: included.flatMap((slip) => slip.lines.map(({ detail, ...line }) => ({ ...line, payslipId: idOf(slip), isManual: false, detail: detail ?? undefined }))),
  });
  await tx.payslipStatutory.createMany({ data: included.flatMap((slip) => slip.statutory.map((row) => ({ ...statutoryRow(row), payslipId: idOf(slip), month: row.month, companyId }))) });
  const [ids, hashes] = [included.map(idOf), included.map(({ hash }) => hash)];
  await tx.$executeRaw`
    UPDATE payslips p SET calc_hash = v.hash
    FROM unnest(${ids}::uuid[], ${hashes}::text[]) AS v(id, hash)
    WHERE p.id = v.id AND p.run_id = ${runId}::uuid`;
  await tx.payrollRun.update({ where: { id: runId }, data: { rules, wageMethod: WAGE_METHOD }, select: { id: true } });
  await savePfAdmin(tx, run);
  return {
    goneHidden: gone.filter(({ employee }) => employee.payHiddenAt),
    built: {
      created: new Set(included.map(({ person }) => person.id)).size,
      removed: outOfRun(gone, included).filter(({ employee }) => !isPayHiddenFrom(user, employee)).map(({ employeeId, employee: { name, employeeCode } }) => ({ employeeId, name, employeeCode, manualLines: 0 })),
      notCalculated: left.map(openPerson), payGaps, ownerOnlyCount,
    },
  };
}

/** Whoever has no payslip in the run any more, each once: a payslip for one month can go while another one stays. */
function outOfRun<T extends { employeeId: string }>(gone: readonly T[], included: MonthNow['included']): T[] {
  const stays = new Set(included.map(({ person }) => person.id));
  return [...new Map(gone.filter(({ employeeId }) => !stays.has(employeeId)).map((payslip) => [payslip.employeeId, payslip])).values()];
}

/**
 * The admin charge for PF that a run carries, from its stored payslips and those that are approved for the same month, whichever run they are in. A company that is
 * not registered in the month pays none. The charge of a run of HR's says nothing of one of the Owner's, which carries the rest.
 */
export async function savePfAdmin(tx: Tx, run: RunOf): Promise<void> {
  await tx.payrollRun.update({ where: { id: run.id }, data: { pfAdmin: await pfAdminOf(tx, run) }, select: { id: true } });
}

const APPROVED = { method: 'FULL', status: { in: ['APPROVED', 'PAID'] } } satisfies Prisma.PayrollRunWhereInput;

async function pfAdminOf(tx: Tx, { id, companyId, periodYear, periodMonth, ownerOnly }: RunOf): Promise<Prisma.Decimal> {
  const { start, end } = monthOfRun({ periodYear, periodMonth });
  const payroll = await tx.hrPayroll.findUnique({ where: { companyId }, select: { pfSince: true } });
  if (!payroll?.pfSince || payroll.pfSince > end) return new Prisma.Decimal(0);
  const told = { ...APPROVED, ...(ownerOnly ? {} : { ownerOnly }), id: { not: id } } satisfies Prisma.PayrollRunWhereInput;
  // The wages of this month alone, also those that the run of another one paid. What this run pays for an earlier month belongs to that one.
  const { _sum: { pfWages } } = await tx.payslipStatutory.aggregate({ where: { companyId, month: start, payslip: { run: { OR: [{ id }, told] } } }, _sum: { pfWages: true } });
  const others = await tx.payrollRun.findMany({ where: { companyId, periodYear, periodMonth, ...told }, select: { pfAdmin: true } });
  return adminChargeOf(addUp([pfWages]), others.map(({ pfAdmin }) => ({ pfWages: addUp([]), carried: pfAdmin })), await loadLawValues(tx), end);
}

/**
 * Once a run of HR's is approved: an approved one of the Owner's for the same month carries more of the charge when that of HR has grown
 * since. It never gets less, because it was approved with what it has.
 */
export async function raiseOwnersPfAdmin(tx: Tx, { companyId, periodYear, periodMonth }: RunOf): Promise<void> {
  const own = await tx.payrollRun.findFirst({ where: { companyId, periodYear, periodMonth, type: 'MONTHLY', ownerOnly: true, ...APPROVED } });
  if (!own) return;
  const pfAdmin = await pfAdminOf(tx, own);
  if (pfAdmin.gt(own.pfAdmin)) await tx.payrollRun.update({ where: { id: own.id }, data: { pfAdmin }, select: { id: true } });
}

type Step = 'generate' | 'review' | 'approve' | 'return' | 'release';
/** `isWhole`: the run holds no pay that is hidden from the person. `cannotApprove`: as in whyNotApprove. `isReleased`: every payslip that the person sees was given out. `hasMoved`: somebody was paid from it. */
type Standing = { status: PayrollRunStatus; isWhole: boolean; hasRules: boolean; isUpToDate: boolean; cannotApprove: string | null; isReleased: boolean; hasMoved: boolean };

/** What this person may do with a run now, so that the website offers nothing that would be refused. A run with hidden pay goes on only with the Owner; calculating a draft takes that pay out. */
function stepsOf(user: RequestUser, rules: HrRules, { status, isWhole, hasRules, isUpToDate, cannotApprove, isReleased, hasMoved }: Standing): Step[] {
  if (!holdsPermission(user.permissions ?? [], 'payroll:manage') || user.apiKeyId || user.supportSessionId) return [];
  const release = isReleased ? [] : (['release'] as const);
  switch (status) {
    case 'DRAFT':
      return [...(hasRules ? (['generate'] as const) : []), ...(isWhole && isUpToDate && maySendForReview(user, rules) ? (['review'] as const) : [])];
    case 'REVIEW':
      return isWhole ? [...(cannotApprove === null ? (['approve'] as const) : []), 'return'] : [];
    case 'APPROVED':
      return [...(user.role === RoleName.OWNER && !hasMoved ? (['return'] as const) : []), ...release];
    case 'PAID':
      return [...release];
  }
}

/** Somebody can have several payslips in one run. */
export const countPeople = (payslips: readonly { employeeId: string }[]): number => new Set(payslips.map(({ employeeId }) => employeeId)).size;

/** Whether a payslip has the pay of its month, and not only what settles earlier ones. */
export const hasPayOfMonth = (lines: readonly { detail: unknown }[]): boolean =>
  lines.some(({ detail }) => { const { of } = (detail ?? {}) as Partial<LineDetail>; return of === 'MONTH' || of === 'HOURS'; });

/** Where a run of the Owner's had a part in what was paid for a month, nobody else reads how much that was, on no line for the month. */
function detailsFor<T extends { month: Date | null; detail: unknown }>(user: RequestUser, lines: readonly T[]): (Omit<T, 'detail'> & { detail: ShownDetail | null })[] {
  const details = lines.map(({ detail, ...line }) => ({ ...line, detail: detail as LineDetail | null }));
  if (seesOwnersRuns(user)) return details;
  const untold = new Set(details.flatMap(({ month, detail }) => (month && detail?.of === 'ARREARS' && detail.withOwners ? [month.getTime()] : [])));
  return details.map((line) => {
    const { month, detail } = line;
    if (!month || !detail || !untold.has(month.getTime())) return line;
    if (detail.of === 'ARREARS') return { ...line, detail: { ...detail, should: null, paid: null, givenUp: money(addUp([])) } };
    return detail.of === 'PF' || detail.of === 'ESI' ? { ...line, detail: { ...detail, wages: null, before: null } } : line;
  });
}

/** In every run: its approval takes `knowsOutOfDate`, and asks for it once the run is out of date. A server from before refuses that field, and its runs do not have this one. */
export const ASKS_OUT_OF_DATE = true as const;

/** An approved run is compared with nothing, and nobody is left out of it. */
const pointsOf = (now: MonthNow | null, status: PayrollRunStatus) => ({
  notCalculated: now && status === 'DRAFT' ? now.left.map(openPerson) : [], payGaps: now && status === 'DRAFT' ? now.payGaps : [],
});

/** A run of the new payroll with its payslips, as this person may see it. `isOn`: the new payroll is switched on. */
export async function fullRun(db: Tx, user: RequestUser, runId: string, { isOn, rules, books }: { isOn: boolean; rules: HrRules; books: PayrollBooks }) {
  const { payslips, pfAdmin, entryNo, bookedOn, bookedPfAdmin, adminShopId, ...run } = await db.payrollRun.findUniqueOrThrow({
    where: { id: runId },
    omit: { rules: true, wageMethod: true, key: true },
    include: {
      payslips: {
        orderBy: { id: 'asc' },
        include: {
          employee: { select: { id: true, name: true, employeeCode: true, payHiddenAt: true } },
          lines: { omit: { payslipId: true, createdAt: true, isManual: true, countsForPt: true, taxable: true }, include: { input: { select: { reason: true, enteredAt: true } } } },
          statutory: { omit: { payslipId: true, companyId: true }, orderBy: { month: 'asc' } },
        },
      },
    },
  });
  const { status, companyId } = run;
  const { start } = monthOfRun(run);
  const [law, dueOf, people, held, now, cannotApprove, paidOf, hasMoved] = await Promise.all([
    loadLawValues(db),
    loadDues(db, companyId, [run]),
    loadRunPeople(db, companyId, run.type === 'MONTHLY' ? [] : [runId]),
    newestHeld(db, companyId, start, seesOwnersRuns(user), runId),
    status === 'DRAFT' || status === 'REVIEW' ? monthNow(db, user, run) : null,
    status === 'REVIEW' ? whyNotApproveNow(db, user, companyId, payslips.map(({ employeeId }) => employeeId)) : null,
    paidOfRuns(db, user, [run]),
    status === 'APPROVED' && hasMoneyMoved(db, runId),
  ]);
  const before = await linesOfMonthBefore(db, held, start);
  const then = `in ${monthInWords(dayBefore(start))}`;
  const notesOf = new Map<string, ShownNote[]>(now?.included.map(({ person, month, notes }) => [slipKey(person.id, month), shownNotes(notes, isOwnerOrHr(user), seesOwnersRuns(user))]));

  const visible = payslips.filter(({ employee }) => !isPayHiddenFrom(user, employee));
  // A total with hidden pay in it, less the payslips, is that pay.
  const isWhole = visible.length === payslips.length;
  // Without lines it only keeps a place, and the person stands among those who are not calculated.
  const shown = visible.filter(({ lines }) => lines.length > 0);
  const total = (amount: Prisma.Decimal) => (isWhole ? money(amount) : null);
  const paidOnTop = isWhole ? companyPart(payslips.flatMap(({ statutory }) => statutory), payslips.flatMap(({ lines }) => lines)) : null;
  const isUpToDate = !!now && payslips.length > 0 && isSameAsNow(now, payslips);
  // Who is the Owner's changes with what is hidden and shown, also after the approval.
  const { ownerOnlyCount } = now ?? (seesOwnersRuns(user) && !run.ownerOnly && run.type === 'MONTHLY' ? await monthNow(db, user, run) : { ownerOnlyCount: 0 });
  const isApproved = status === 'APPROVED' || status === 'PAID';
  const releases = releasesOf(isApproved ? await db.payslipVersion.findMany({ where: { companyId, runId }, include: { file: { select: { id: true } } } }) : []);
  const releaseOf = ({ employeeId, forYear, forMonth }: Pick<Payslip, 'employeeId' | 'forYear' | 'forMonth'>) => releases({ employeeId, month: payMonth(forYear, forMonth).start });
  // Without a choice of where the days come from a calculation is always refused.
  const actions = isOn ? stepsOf(user, rules, { status, isWhole, hasRules: !!now?.rules, isUpToDate, cannotApprove, hasMoved, isReleased: shown.every((payslip) => !!releaseOf(payslip).released) }) : [];
  return {
    ...run,
    method: 'FULL' as const,
    /** Whom the entry would show is said only to whoever can approve now, and they see everybody in the run. */
    books: await books.ofRun(db, { ...run, pfAdmin, entryNo, bookedOn, bookedPfAdmin, adminShopId }, actions.includes('approve')),
    grossTotal: total(run.grossTotal), deductionsTotal: total(run.deductionsTotal), netTotal: total(run.netTotal), employeeCount: countPeople(shown),
    actions,
    cannotApprove,
    /** Of the people that this person sees. */
    paid: paidOf(run.id),
    // Both can be those of somebody whose pay is hidden.
    ...(isWhole ? {} : { paymentDate: null, paymentReference: null }),
    lastDay: shownDay(run.lastDay), payDue: shownDay(dueOf(run)),
    /** Who is in a leaver or an extra run. Undefined for a monthly one. */
    people: people.get(runId)?.filter((person) => !isPayHiddenFrom(user, person)).map(({ id, name }) => ({ id, name })),
    calculation: calculationOf(payslips),
    /** Null: calculated by an older server, or not at all, or with hidden pay in it. */
    employer: paidOnTop && { ...paidOnTop, pfAdmin: money(pfAdmin), total: money(addUp([paidOnTop.total, pfAdmin])) },
    payslips: shown.map(({ id, employeeId, employee: { payHiddenAt: _payHiddenAt, ...employee }, forYear, forMonth, gross, deductions, net, lines, statutory, printed }) => {
      const facts = printed as Printed | null;
      const [month, holdsMonth] = [payMonth(forYear, forMonth).start, hasPayOfMonth(lines)];
      // Compared are the payslips that have the pay of the two months.
      const was = holdsMonth && month.getTime() === start.getTime() ? before.get(employeeId) : undefined;
      return {
        id, employeeId, month: monthText(month), holdsMonth, employee: facts ? { ...employee, name: facts.name, employeeCode: facts.employeeCode } : employee,
        release: isApproved ? releaseOf({ employeeId, forYear, forMonth }) : undefined, gross: money(gross), deductions: money(deductions), net: money(net),
        lastMonthNet: was ? money(netOf(was)) : null, causes: was ? causesOf(was, lines as SlipLine[], then) : [],
        /** Null also on a payslip with nothing but arrears, which counts no days. */
        facts: facts?.days ? { designation: facts.designation, department: facts.department, shop: facts.shop, days: facts.days } : null,
        employer: companyPart(statutory, lines), wages: countedWages(statutory.filter((row) => row.month.getTime() === month.getTime()), lines, law), notes: notesOf.get(slipKey(employeeId, month)) ?? [],
        lines: detailsFor(user, lines.sort(inOrder)).map(({ amount, month: settles, input, inputId: _inputId, ...line }) => ({
          ...line, month: settles && monthText(settles), amount: money(amount), isManual: false as const, reason: input?.reason ?? null,
        })),
      };
    }),
    ...pointsOf(now, status),
    /** For the Owner alone: people of the month who are the Owner's, and not in this run. */
    ownerOnlyCount,
    /** In the Owner's own run, before it is sent for review or back. */
    ...(run.ownerOnly && { warning: await warningBeforeStep(db, run) }),
    /** People who have a payslip in this run that this person may not see, because their pay was hidden since. */
    hiddenSinceCount: countPeople(payslips) - countPeople(visible),
    /** People whose month another run holds. One of the Owner's is told to nobody else. */
    elsewhere: now ? now.elsewhere.filter(({ person, ownerOnly }) => !isPayHiddenFrom(user, person) && (!ownerOnly || seesOwnersRuns(user))).map(({ person: { id, name }, runId: holder }) => ({ id, name, runId: holder })) : [],
    outOfDate: !!now && payslips.length > 0 && !isUpToDate,
    asksOutOfDate: ASKS_OUT_OF_DATE,
  };
}
