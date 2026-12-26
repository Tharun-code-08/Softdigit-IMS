import type { Prisma } from '@prisma/client';
import { loadCompanyRules } from '../../hr-settings/company-rules.loader';
import { loadLawValues } from '../../hr-settings/law-values';
import { versionOn } from '../../hr-setup/shift-times';
import { payMonth } from '../month-pay';
import { NOT_CORRECTED } from '../pay-lines';
import { loadUndecided } from '../statutory/cover-facts';
import type { SetupFacts, StartFacts } from './start-check';

type Tx = Prisma.TransactionClient;

/** The first day of the month from which the new payroll makes the runs. Null: the company has not started it. */
export const firstPayMonth = async (db: Pick<Tx, 'hrPayroll'>, companyId: string): Promise<Date | null> =>
  (await db.hrPayroll.findUnique({ where: { companyId }, select: { firstMonth: true } }))?.firstMonth ?? null;

/** What a company has entered for the new payroll, with everything that the pages show of it. */
export async function loadSetupFacts(db: Tx, companyId: string, today: Date) {
  // Before the rest: when somebody changes something between the two reads, the page has an old version and must reload.
  const payroll = await db.hrPayroll.findUnique({ where: { companyId } });
  const [rules, law, employees, shops, places] = await Promise.all([
    loadCompanyRules(db, companyId),
    loadLawValues(db),
    db.employee.findMany({
      where: { companyId },
      select: {
        id: true, name: true, status: true, isActive: true, joiningDate: true, exitDate: true, shopId: true,
        homeShops: { select: { validFrom: true, shopId: true } },
        jobLines: { select: { validFrom: true, apprentice: true } },
      },
    }),
    db.shop.findMany({ where: { companyId }, select: { id: true, shopName: true, isActive: true, hrRules: { select: { state: true, localBodyId: true } } } }),
    db.hrLocalBody.findMany({ where: { companyId }, include: { rates: { orderBy: { validFrom: 'desc' } } } }),
  ]);
  return {
    rules, law, payroll, places,
    people: employees.map(({ shopId, homeShops, jobLines, ...person }) => ({
      ...person,
      // As loadRoster does it: without lines the shop of the record holds on every day.
      homeShops: homeShops.length ? homeShops : [{ validFrom: null, shopId }],
      apprentice: versionOn(jobLines, today)?.apprentice ?? false,
    })),
    shops: shops.map(({ shopName, hrRules, ...shop }) => ({ ...shop, name: shopName, state: hrRules?.state ?? null, localBodyId: hrRules?.localBodyId ?? null })),
  } satisfies SetupFacts;
}

/** The runs of a month and of every later one, for a query. */
export function runsFrom(month: Date) {
  const [year, first] = [month.getUTCFullYear(), month.getUTCMonth() + 1];
  return { OR: [{ periodYear: { gt: year } }, { periodYear: year, periodMonth: { gte: first } }] } satisfies Prisma.PayrollRunWhereInput;
}

/** With the runs and the pay lines from the first day on, and everybody whose PF or ESI is open then. */
export async function loadStartFacts(db: Tx, companyId: string, today: Date, firstDay: Date): Promise<StartFacts> {
  const facts = await loadSetupFacts(db, companyId, today);
  const undecided = await loadUndecided(db, companyId, firstDay);
  const runs = await db.payrollRun.findMany({ where: { companyId, ...runsFrom(firstDay) }, select: { periodYear: true, periodMonth: true, status: true } });
  const lines = await db.employeeSalaryStructureLine.findMany({
    where: { companyId, AND: [NOT_CORRECTED, { OR: [{ effectiveTo: null }, { effectiveTo: { gte: firstDay } }] }] },
    select: {
      effectiveFrom: true, effectiveTo: true, endReason: true, payType: true,
      employee: { select: { id: true, name: true, exitDate: true } },
      component: { select: { id: true, name: true, type: true, kind: true, wageGroup: true } },
    },
  });
  return {
    ...facts, undecided,
    runs: runs.map(({ periodYear, periodMonth, status }) => ({ month: payMonth(periodYear, periodMonth).start, status })),
    lines: lines.map(({ employee, component, ...line }) => ({ ...line, person: employee, part: component })),
  };
}
