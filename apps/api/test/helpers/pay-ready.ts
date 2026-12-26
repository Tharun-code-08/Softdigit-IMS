import type { RequestUser } from '../../src/common/types/request-user';
import type { FeatureFlagsService } from '../../src/common/workflow-engine/ops/feature-flags.service';
import type { HrEsiCoverKind, HrPfCoverKind, PayrollRunStatus } from '@prisma/client';
import { parseDay } from '../../src/modules/payroll/pay-lines';
import { monthStart } from '../../src/modules/payroll/pay-months';
import { loadWithoutTotals } from '../../src/modules/payroll/opening/totals.loader';
import type { PayrollService } from '../../src/modules/payroll/payroll.service';
import { loadCoverFacts } from '../../src/modules/payroll/statutory/cover-facts';
import { openCovers } from '../../src/modules/payroll/statutory/covers';
import type { PrismaService } from '../../src/prisma/prisma.service';

/** The parts of HR that the new payroll stands on, and the new payroll. */
export const PAY_SWITCHES = ['hr-office', 'hr-people', 'hr-payroll'] as const;

const PLACES = { CHENNAI: { name: 'Chennai', amounts: [0, 180, 425, 930, 1025, 1250] }, TOWN: { name: 'Madurai', amounts: [0, 135, 315, 690, 1025, 1250] } };
/**
 * Enters everything that a company needs before it can start the new payroll from October 2026 on, with its switches on.
 * Answers two of its pay parts: basic pay, and a PF deduction that people type. The company is registered for PF and ESI, so
 * nobody gets a payslip before it is decided whether they are in them. Its shop is in Chennai, where HR has to confirm the
 * professional tax of each person, or in a town, where the rule gives it.
 */
export async function payReady(
  prisma: PrismaService, flags: Pick<FeatureFlagsService, 'setEnabled'>, { companyId, shopId, userId }: { companyId: string; shopId: string; userId: string }, { registered = true, place: kind = 'CHENNAI' }: { registered?: boolean; place?: 'CHENNAI' | 'TOWN' } = {},
) {
  for (const feature of PAY_SWITCHES) await flags.setEnabled(companyId, feature, true);
  const [from, now] = [parseDay('2026-10-01'), new Date()];
  const { name, amounts } = PLACES[kind];
  const place = await prisma.hrLocalBody.create({ data: { companyId, name, kind } });
  await prisma.hrLocalBodyRate.create({
    data: { companyId, localBodyId: place.id, validFrom: from, amounts, document: 'Notice', documentDate: from, confirmedById: userId, confirmedAt: now },
  });
  await prisma.hrShopRules.create({ data: { companyId, shopId, state: 'TN', localBodyId: place.id } });
  await prisma.hrCompanyRule.create({ data: { companyId, key: 'DAYS_FROM', value: 'TYPED', validFrom: from, reason: 'Typed by HR', setById: userId } });
  const registration = registered ? { pfRegistered: true, pfCode: 'TNMAS0012345000', pfSince: from, esiRegistered: true, esiCode: '51000123450000999', esiSince: from } : { pfRegistered: false, esiRegistered: false };
  await prisma.hrPayroll.create({ data: { companyId, defaultShopId: shopId, ...registration, version: 1, changedById: userId, changedAt: now } });
  return {
    basic: await prisma.salaryComponent.create({ data: { companyId, code: 'BASIC', name: 'Basic pay', kind: 'BASIC', wageGroup: 'FULL' } }),
    pf: await prisma.salaryComponent.create({ data: { companyId, code: 'PF', name: 'PF', type: 'DEDUCTION', kind: 'OLD_STATUTORY' } }),
  };
}

/** The new payroll makes the runs from a month such as '2027-01' on, without the checks of a start. */
export const startedFrom = (prisma: PrismaService, companyId: string, month: string) => prisma.hrPayroll.update({ where: { companyId }, data: { firstMonth: monthStart(month) } });

/**
 * Decides about PF and ESI of everybody, which a start with a month such as '2027-01' needs once people have pay: as it is
 * proposed, and out where the server can only ask. Straight into the tables, so the history stays that of the test.
 * With the opening totals that the start asks for as well.
 */
export async function decideCovers(prisma: PrismaService, { companyId, userId }: { companyId: string; userId: string }, firstMonth: string) {
  const { company, people } = await loadCoverFacts(prisma, companyId);
  const month = monthStart(firstMonth);
  for (const person of people) {
    const { pf, esi } = openCovers(person, company, month, month);
    const row = { companyId, employeeId: person.id, month, enteredById: userId, enteredAt: new Date() };
    if (pf) await prisma.hrPfCover.create({ data: { ...row, cover: pf.cover ?? 'OUT', proposed: pf.cover, employeeOn: 'CEILING', employerOn: 'CEILING' } });
    if (esi) await prisma.hrEsiCover.create({ data: { ...row, cover: esi.cover ?? 'OUT', proposed: esi.cover, until: esi.until } });
  }
  await enterTotals(prisma, { companyId, userId }, firstMonth);
}

/** Enters opening totals for everybody who needs them for a start with this month and has none. Straight into the table as well. */
export async function enterTotals(prisma: PrismaService, { companyId, userId }: { companyId: string; userId: string }, firstMonth: string) {
  const month = monthStart(firstMonth);
  for (const { id: employeeId } of await loadWithoutTotals(prisma, companyId, month)) {
    const row = { firstMonth: month, pay: 0, payWithoutBonus: 0, incomeTax: 0, version: 1, changedById: userId, changedAt: new Date() };
    await prisma.hrOpeningTotals.upsert({ where: { employeeId }, create: { ...row, companyId, employeeId }, update: row });
  }
}

/**
 * Makes people free from professional tax, for a test about something else: nobody has to decide about it then. With version 0, as
 * somebody about whom nothing is decided has it.
 */
export const freeFromTax = (prisma: PrismaService, companyId: string, ...employeeIds: string[]) =>
  prisma.hrPersonStatutory.createMany({ data: employeeIds.map((employeeId) => ({ companyId, employeeId, ptFreeReason: 'By the rule', version: 0, changedById: employeeId, changedAt: new Date() })) });

/** The pay line that was stored, where no change waits for the Owner. */
export function stored<T extends object>(answer: T): Exclude<T, { waits: true }> {
  if ('waits' in answer) throw new Error('This change waits for the Owner');
  return answer as Exclude<T, { waits: true }>;
}

/** Decides about one person from a month such as '2026-10' on. Straight into the tables, as above. */
export async function setCovers(prisma: PrismaService, { companyId, userId, employeeId }: { companyId: string; userId: string; employeeId: string }, month: string, { pf, esi }: { pf: HrPfCoverKind; esi: HrEsiCoverKind }) {
  const row = { companyId, employeeId, month: monthStart(month), enteredById: userId, enteredAt: new Date() };
  await prisma.hrPfCover.create({ data: { ...row, cover: pf, employeeOn: 'CEILING', employerOn: 'CEILING' } });
  await prisma.hrEsiCover.create({ data: { ...row, cover: esi } });
}

/**
 * Moves a run of the new payroll without its steps, for a test about something else. As a review does it, each payslip with the pay of its
 * month holds that month from then on, and the time of the review stays until the run is a draft again.
 */
export async function setRunStatus(prisma: PrismaService, id: string, status: PayrollRunStatus) {
  const { reviewedAt } = await prisma.payrollRun.findUniqueOrThrow({ where: { id }, select: { reviewedAt: true } });
  const payslips = await prisma.payslip.findMany({ where: { runId: id, lines: { some: { source: 'PAY' } } }, select: { id: true, forYear: true, forMonth: true } });
  for (const { id: payslipId, forYear, forMonth } of payslips) {
    await prisma.payslip.update({ where: { id: payslipId }, data: { holdsMonth: status === 'DRAFT' ? null : new Date(Date.UTC(forYear, forMonth - 1, 1)) } });
  }
  return prisma.payrollRun.update({ where: { id }, data: { status, reviewedAt: status === 'DRAFT' ? null : (reviewedAt ?? new Date()) } });
}

/** Reads the check of a run of the new payroll and sends the run for review with every point confirmed, as the page does. */
export async function sendForReview(payroll: PayrollService, user: RequestUser, runId: string) {
  const { calculation, lookAt } = await payroll.checkRun(user, runId);
  return payroll.review(user, runId, { calculation, confirmed: lookAt.map(({ code, employeeId, hash }) => ({ code, employeeId, hash })) });
}
