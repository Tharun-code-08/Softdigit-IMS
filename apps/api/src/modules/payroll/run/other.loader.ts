import type { PayrollRun, Prisma } from '@prisma/client';
import { lawOn, loadLawValues, TAMIL_NADU } from '../../hr-settings/law-values';
import { type RosterHoliday, shopOn } from '../../hr-setup/roster-day';
import type { OtherFacts, OtherOne } from '../month/other-run';
import { FINISHED } from '../month/finished';
import { payMonth } from '../month-pay';
import { formatDay } from '../pay-lines';
import { groupBy } from '../run-staff';
import { leaverDue } from './leaver';

/** What is stored about leaver and extra runs, beside what every run needs. */

type Tx = Prisma.TransactionClient;
type Run = Pick<PayrollRun, 'id' | 'companyId' | 'periodYear' | 'periodMonth' | 'lastDay' | 'reviewedAt'>;

export const RUN_INPUT = {
  employeeId: true, id: true, month: true, kind: true, componentId: true, amount: true, number: true, missedMonth: true, paidBy: true, consent: true, reason: true, enteredAt: true,
} satisfies Prisma.HrPayInputSelect;

/** Who is in such a run, what is typed for it, and what other finished ones have of the same people. In as many queries for 200 of them as for one. */
export async function loadOther(db: Tx, { id, companyId, periodYear, periodMonth, lastDay, reviewedAt }: Run): Promise<{ people: string[]; factsOf: (employeeId: string) => OtherFacts }> {
  const people = (await db.hrRunPerson.findMany({ where: { companyId, runId: id }, orderBy: { employeeId: 'asc' }, select: { employeeId: true } })).map(({ employeeId }) => employeeId);
  const theirs = { employeeId: { in: people } };
  const [typed, others] = await Promise.all([
    db.hrPayInput.findMany({ where: { companyId, runId: id, takenOutAt: null }, select: RUN_INPUT }),
    // As for what was taken: a run in review knows nothing of one that was sent for review after it.
    db.payrollRun.findMany({
      where: { companyId, ...FINISHED, type: { not: 'MONTHLY' }, id: { not: id }, people: { some: theirs }, ...(reviewedAt && { reviewedAt: { lt: reviewedAt } }) },
      orderBy: [{ reviewedAt: 'desc' }, { id: 'asc' }],
      select: {
        id: true, type: true, ownerOnly: true, periodYear: true, periodMonth: true, lastDay: true, reviewedAt: true, people: { where: theirs, select: { employeeId: true } },
        inputs: { where: { ...theirs, kind: 'LEAVE_DAYS', takenOutAt: null }, select: { employeeId: true, number: true } },
      },
    }),
  ]);
  const typedOf = groupBy(typed, ({ employeeId }) => employeeId);
  return {
    people,
    factsOf: (employeeId) => {
      const own = others.filter((run) => run.people.some((one) => one.employeeId === employeeId)).map((run) => ({ ...run, month: payMonth(run.periodYear, run.periodMonth).start }));
      const leaveIn = ({ inputs }: (typeof own)[number]) => inputs.find((input) => input.employeeId === employeeId)?.number ?? null;
      const isSameDay = (run: (typeof own)[number]) => !!lastDay && run.lastDay?.getTime() === lastDay.getTime();
      const ofRun = typedOf.get(employeeId) ?? [];
      const isTypedHere = ofRun.some(({ kind, number }) => kind === 'LEAVE_DAYS' && number?.gt(0));
      const before = own.find((run) => (isTypedHere || !isSameDay(run)) && leaveIn(run)?.gt(0));
      return {
        typed: ofRun, isLeavePaid: own.some((run) => isSameDay(run) && leaveIn(run) !== null),
        leaveBefore: before ? { id: before.id, month: before.month, days: leaveIn(before)!, ownerOnly: before.ownerOnly } : null,
        elsewhere: own.filter((run) => run.periodYear === periodYear && run.periodMonth === periodMonth).map(({ id: runId, type, ownerOnly, month, reviewedAt: at }): OtherOne => ({ id: runId, type, ownerOnly, month, reviewedOn: at! })),
      };
    },
  };
}

type Leaving = { employeeId: string; lastDay: Date };
/** When the last pay of each of them is due, by the holidays of the home shop on the last day. */
export async function loadLeaverDue(db: Pick<Tx, 'hrHoliday' | 'hrHomeShop' | 'employee' | 'hrLawValue'>, companyId: string, leaving: readonly Leaving[]): Promise<(one: Leaving) => Date> {
  if (!leaving.length) return ({ lastDay }) => lastDay;
  const id = { in: [...new Set(leaving.map(({ employeeId }) => employeeId))] };
  const first = leaving.reduce((day, { lastDay }) => (lastDay < day ? lastDay : day), leaving[0].lastDay);
  const [law, holidays, homes, people] = await Promise.all([
    loadLawValues(db),
    db.hrHoliday.findMany({ where: { companyId, date: { gt: first } }, select: { date: true, name: true, allShops: true, shops: { select: { shopId: true } } } }),
    db.hrHomeShop.findMany({ where: { companyId, employeeId: id }, select: { employeeId: true, validFrom: true, shopId: true } }),
    db.employee.findMany({ where: { companyId, id }, select: { id: true, shopId: true } }),
  ]);
  const [homesOf, shopOf] = [groupBy(homes, ({ employeeId }) => employeeId), new Map(people.map((person) => [person.id, person.shopId]))];
  const days = holidays.map(({ shops, ...holiday }): RosterHoliday => ({ ...holiday, shopIds: shops.map(({ shopId }) => shopId) }));
  return ({ employeeId, lastDay }) => {
    // As loadRoster does it: without lines the shop of the record holds on every day.
    const homeShops = homesOf.get(employeeId) ?? [{ validFrom: null, shopId: shopOf.get(employeeId) ?? null }];
    return leaverDue(lastDay, lawOn(law, 'LEAVER_PAY', TAMIL_NADU, lastDay)!.workingDays, days, shopOn({ homeShops }, lastDay));
  };
}

type RunPeople = { id: string; name: string; payHiddenAt: Date | null; userId: string | null };
/** The people of these runs, by the id of the run and in the order of their names. A monthly run has none. */
export async function loadRunPeople(db: Pick<Tx, 'hrRunPerson'>, companyId: string, runIds: string[]): Promise<Map<string, RunPeople[]>> {
  if (!runIds.length) return new Map();
  const rows = await db.hrRunPerson.findMany({
    where: { companyId, runId: { in: runIds } }, orderBy: [{ employee: { name: 'asc' } }, { employeeId: 'asc' }], select: { runId: true, employee: { select: { id: true, name: true, payHiddenAt: true, userId: true } } },
  });
  return new Map([...groupBy(rows, ({ runId }) => runId)].map(([runId, ofRun]) => [runId, ofRun.map(({ employee }) => employee)]));
}

/** What the page of a run and the list say about its kind. `payDue`: null for an extra run. */
export const shownDay = (day: Date | null): string | null => day && formatDay(day);
