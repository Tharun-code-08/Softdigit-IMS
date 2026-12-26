import { type PayrollRun, Prisma } from '@prisma/client';
import { buildCompanyPartyLines } from '../../../common/pdf/builders/shop-company';
import { BRANDING_IDENTITY_SELECT, resolveBrandingIdentity } from '../../../common/branding/branding-identity';
import type { RequestUser } from '../../../common/types/request-user';
import { companyToday } from '../../../common/utils/tenant-today';
import { lockPeople } from '../../../common/auth/staff-phones';
import { recordHrChanges } from '../../employees/hr-history';
import { byName } from '../../hr-setup-list/setup-facts';
import { inOrder } from '../month/line-order';
import { payMonth } from '../month-pay';
import { formatDay } from '../pay-lines';
import { monthText } from '../pay-months';
import type { Printed } from '../run/printed';
import { groupBy } from '../run-staff';
import { seenPayslips } from '../seen-pay';
import { keptPayslip } from './kept-payslip';
import { notFrozen } from './payslip-refusals';

type Tx = Prisma.TransactionClient;
type Run = Pick<PayrollRun, 'id' | 'companyId' | 'type' | 'ownerOnly'>;

const keyOf = ({ employeeId, month }: { employeeId: string; month: Date }) => `${employeeId} ${monthText(month)}`;

/** The address that stands under the name of the company. */
async function companyLinesOf(tx: Tx, companyId: string): Promise<string[]> {
  const company = await tx.company.findUniqueOrThrow({ where: { id: companyId }, select: { companyName: true, address: true, brandingProfile: { select: BRANDING_IDENTITY_SELECT } } });
  const { address, gstin } = resolveBrandingIdentity({ company, companyProfile: company.brandingProfile });
  return buildCompanyPartyLines({ address, gstin });
}

/**
 * Gives out the payslips of these people that are not given out yet, and says how many. The run is approved or paid. The locks have
 * the order of every step of a run: its row, which the caller holds already, and then the people by id. The PDFs are made after the transaction, by PayslipFilesService.
 */
export async function releasePayslips(tx: Tx, user: RequestUser, run: Run, employeeIds: readonly string[]): Promise<number> {
  const { id: runId, companyId } = run;
  // A real change of the row, not a mere lock: somebody who sends the run back in this moment would go on with an older picture, in
  // which these payslips are not there, and leave them given out.
  await tx.$executeRaw`UPDATE payroll_runs SET updated_at = updated_at WHERE id = ${runId}::uuid AND company_id = ${companyId}::uuid`;
  await lockPeople(tx, companyId, [...employeeIds]);
  const ofPeople = { companyId, runId, employeeId: { in: [...employeeIds] } };
  const payslips = await tx.payslip.findMany({
    where: { ...ofPeople, lines: { some: {} } },
    orderBy: { id: 'asc' },
    select: {
      id: true, employeeId: true, forYear: true, forMonth: true, gross: true, deductions: true, net: true, printed: true,
      lines: { select: { id: true, componentId: true, name: true, type: true, kind: true, source: true, amount: true, detail: true, month: true, input: { select: { reason: true, enteredAt: true } } } },
      statutory: { select: { month: true, pfEmployer: true, pension: true, insurance: true, esiEmployer: true, welfareEmployer: true }, orderBy: { month: 'desc' } },
    },
  });
  const before = await tx.payslipVersion.findMany({ where: ofPeople, select: { employeeId: true, month: true, version: true, takenBackAt: true } });
  const isOut = new Set(before.filter(({ takenBackAt }) => !takenBackAt).map(keyOf));
  const last = new Map<string, number>();
  for (const version of before) last.set(keyOf(version), Math.max(version.version, last.get(keyOf(version)) ?? 0));

  // The lines as the page of the run shows them.
  const open = payslips.map(({ forYear, forMonth, lines, ...payslip }) => ({ ...payslip, lines: lines.sort(inOrder), month: payMonth(forYear, forMonth).start })).filter((payslip) => !isOut.has(keyOf(payslip)));
  if (!open.length) return 0;
  if (open.some(({ printed }) => !printed)) throw notFrozen();
  const [companyLines, day, now] = [await companyLinesOf(tx, companyId), formatDay(await companyToday(tx, companyId)), new Date()];
  const versions = open.map(({ id: payslipId, employeeId, printed, ...payslip }) => {
    const version = (last.get(keyOf({ employeeId, month: payslip.month })) ?? 0) + 1;
    const kept = keptPayslip({ ...payslip, printed: printed as Printed }, { type: run.type, version, day, companyLines });
    return { companyId, runId, payslipId, employeeId, month: payslip.month, version, ownerOnly: run.ownerOnly, printed: kept, releasedById: user.id, releasedAt: now };
  });
  await tx.payslipVersion.createMany({ data: versions });
  await recordHrChanges(tx, user, { action: 'PAYSLIP_RELEASED', runId, people: versions.map(({ employeeId, month, version, ownerOnly }) => ({ employeeId, ownerOnly, changes: changesOf(month, version) })) });
  return versions.length;
}

const RUN = { id: true, type: true, ownerOnly: true, periodYear: true, periodMonth: true } satisfies Prisma.PayrollRunSelect;
/** The payslips that were not given out yet, of people whom this person sees, in the runs `r` of the company that are approved or paid and that `which` names. */
async function notGivenOut(tx: Tx, user: RequestUser, companyId: string, which: Prisma.Sql) {
  const open = await tx.$queryRaw<{ id: string }[]>`
    SELECT p.id FROM payslips p JOIN payroll_runs r ON r.id = p.run_id
    WHERE r.company_id = ${companyId}::uuid AND ${which} AND EXISTS (SELECT 1 FROM payslip_lines l WHERE l.payslip_id = p.id)
      AND NOT EXISTS (SELECT 1 FROM payslip_versions v WHERE v.run_id = p.run_id AND v.employee_id = p.employee_id AND v.month = make_date(p.for_year, p.for_month, 1) AND v.taken_back_at IS NULL)`;
  if (!open.length) return [];
  return tx.payslip.findMany({ where: { AND: [{ companyId, id: { in: open.map(({ id }) => id) } }, seenPayslips(user)] }, select: { employee: { select: { id: true, name: true, employeeCode: true } }, run: { select: RUN } } });
}
type Waiting = Awaited<ReturnType<typeof notGivenOut>>;
const eachOnce = (payslips: Waiting) => [...new Map(payslips.map(({ employee }) => [employee.id, employee])).values()];

/** The people whom this person sees in an approved run and who still wait for a payslip of it, each once. */
export const withoutPayslip = async (tx: Tx, user: RequestUser, { id: runId, companyId }: Pick<Run, 'id' | 'companyId'>) => eachOnce(await notGivenOut(tx, user, companyId, Prisma.sql`r.id = ${runId}::uuid`));

/** The same for every run that is paid, the newest month first. In as many queries for many runs and people as for one. */
export async function paidWithoutPayslip(tx: Tx, user: RequestUser, companyId: string): Promise<{ run: Waiting[number]['run']; people: Waiting[number]['employee'][] }[]> {
  const waiting = await notGivenOut(tx, user, companyId, Prisma.sql`r.method = 'FULL' AND r.status = 'PAID'`);
  return [...groupBy(waiting, ({ run }) => run.id).values()]
    .map((payslips) => ({ run: payslips[0].run, people: eachOnce(payslips).sort(byName) }))
    .sort(({ run: a }, { run: b }) => b.periodYear - a.periodYear || b.periodMonth - a.periodMonth || Number(a.ownerOnly) - Number(b.ownerOnly) || (a.id < b.id ? -1 : 1));
}

/** Those of these people whose payslips can be given out. An older server did not keep at the review what is printed on them. */
export async function withPrinted(tx: Tx, { id: runId, companyId }: Pick<Run, 'id' | 'companyId'>, employeeIds: readonly string[]): Promise<string[]> {
  const without = await tx.payslip.findMany({ where: { companyId, runId, employeeId: { in: [...employeeIds] }, lines: { some: {} }, printed: { equals: Prisma.DbNull } }, select: { employeeId: true } });
  const left = new Set(without.map(({ employeeId }) => employeeId));
  return employeeIds.filter((id) => !left.has(id));
}

/** All payslips of a run that goes back to draft: they do not count any more, and the next ones have a higher number. In its transaction. */
export async function takeBackPayslips(tx: Tx, user: RequestUser, { id: runId, companyId, ownerOnly }: Pick<Run, 'id' | 'companyId' | 'ownerOnly'>): Promise<void> {
  const taken = await tx.payslipVersion.updateManyAndReturn({
    where: { companyId, runId, takenBackAt: null }, data: { takenBackAt: new Date(), takenBackById: user.id }, select: { employeeId: true, month: true, version: true },
  });
  await recordHrChanges(tx, user, { action: 'PAYSLIP_TAKEN_BACK', runId, people: taken.map(({ employeeId, month, version }) => ({ employeeId, ownerOnly, changes: changesOf(month, version) })) });
}

/** What the history says about a payslip. */
export const changesOf = (month: Date, version: number) => [{ field: 'payslipMonth', to: monthText(month) }, { field: 'version', to: String(version) }];
