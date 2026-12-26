import { ConflictException, Injectable } from '@nestjs/common';
import { Prisma } from '@prisma/client';
import { isPayHiddenFrom } from '../../../common/auth/hidden-pay';
import { isOwnerOrHr } from '../../../common/auth/hr-office.service';
import type { RequestUser } from '../../../common/types/request-user';
import { requireCompanyId } from '../../../common/utils/shop-scope';
import { companyToday } from '../../../common/utils/tenant-today';
import { PrismaService } from '../../../prisma/prisma.service';
import { refused } from '../../hr-setup/refusals';
import { byName } from '../../hr-setup-list/setup-facts';
import { companyPart, statutoryRow, type StatutoryRow } from '../month/company-part';
import { addUp } from '../month/finished';
import type { MonthLine } from '../month/month-lines';
import { type LoadedPerson, loadMonth } from '../month/month.loader';
import { type PersonMonth, personMonth, type Problem, TYPED_DAYS, whyNotIn, worksOf } from '../month/person-month';
import { type MonthInput, numbersFor, wrongNumber } from '../month/typed-inputs';
import { monthOf, type PayMonth } from '../month-pay';
import { checkedPayMonth, monthInWords } from '../pay-months';
import { causesOf, type SlipLine } from '../run/compare';
import { SLIP_LINE } from '../run/held';
import { RUN_OF_A_MONTH } from '../run-method';
import { groupBy } from '../run-staff';
import { adminChargeOf } from '../statutory/contributions';
import { loadCoverFacts } from '../statutory/cover-facts';
import { esiProposal, pfProposal } from '../statutory/covers';
import { money } from '../statutory/pay-view';
import { assumed, companyNotes } from './assumed';
import type { TrialDto, TrialPersonDto, WorkOutTrialDto } from './trial.dto';

type Tx = Prisma.TransactionClient;
type Sums = { gross: Prisma.Decimal; deductions: Prisma.Decimal; net: Prisma.Decimal };
type Before = Sums & { lines: SlipLine[] };
/** One person of the trial, with the amounts that the totals are added up from. */
type Tried = { person: LoadedPerson; employedDays: number; takes: TrialPersonDto['takes']; said: Problem[]; result: PersonMonth | null; before: Before | null };

const inTexts = ({ gross, deductions, net }: Sums) => ({ gross: money(gross), deductions: money(deductions), net: money(net) });
const sumsOf = (lines: readonly MonthLine[]): Sums => {
  const [gross, deductions] = (['EARNING', 'DEDUCTION'] as const).map((type) => addUp(lines.filter((line) => line.type === type).map(({ amount }) => amount)));
  return { gross, deductions, net: gross.minus(deductions) };
};
const together = (all: readonly Sums[]): Sums => ({ gross: addUp(all.map(({ gross }) => gross)), deductions: addUp(all.map(({ deductions }) => deductions)), net: addUp(all.map(({ net }) => net)) });

const NO_PART = { pf: '0.00', pension: '0.00', insurance: '0.00', esi: '0.00', welfareFund: '0.00', missedPf: '0.00', total: '0.00' };

/** A month before the start in the way of the new payroll, beside the run of before. It reads one moment and writes nothing. */
@Injectable()
export class TrialService {
  constructor(private readonly prisma: PrismaService) {}

  workOut(user: RequestUser, asked: WorkOutTrialDto): Promise<TrialDto> {
    return this.prisma.$transaction((tx) => workOut(tx, user, asked), { isolationLevel: Prisma.TransactionIsolationLevel.RepeatableRead, timeout: 30_000 });
  }
}

async function workOut(tx: Tx, user: RequestUser, { month: asked, numbers }: WorkOutTrialDto): Promise<TrialDto> {
  const companyId = requireCompanyId(user);
  const start = checkedPayMonth('month', asked, await companyToday(tx, companyId));
  const setup = await tx.hrPayroll.findUnique({ where: { companyId }, select: { firstMonth: true, pfRegistered: true, esiRegistered: true, pfSince: true } });
  if (setup?.firstMonth && start >= setup.firstMonth) {
    throw new ConflictException({ message: `From ${monthInWords(setup.firstMonth)} on the run itself is a draft to look at.`, code: 'NOT_A_TRIAL' });
  }
  const month = monthOf(start);
  const { people: loaded, ...facts } = await loadMonth(tx, companyId, start);
  // As if the new payroll began with it: the opening totals for this month count. Its days are typed here, wherever they come from later.
  const company = { ...facts, ...TYPED_DAYS, firstMonth: start };
  const covers = await loadCoverFacts(tx, companyId);
  const memberOf = new Map(covers.people.map((person) => [person.id, person]));
  const before = await loadBefore(tx, companyId, month);
  const typed = groupBy(numbers, ({ employeeId }) => employeeId);
  const tellsFacts = isOwnerOrHr(user);

  const tryOut = (person: LoadedPerson): Tried | null => {
    const member = memberOf.get(person.id)!;
    const trial = assumed({ ...person, inputs: [] }, company, month, (parts) => {
      const withParts = { ...covers.company, parts };
      return { pf: pfProposal(member, withParts, start), esi: esiProposal(member, withParts, start) };
    }, tellsFacts);
    const works = worksOf(trial.person, trial.company.parts, month);
    const said = [...trial.said];
    const inputs: MonthInput[] = [];
    for (const { kind, number: text } of works ? (typed.get(person.id) ?? []) : []) {
      const number = new Prisma.Decimal(text);
      const wrong = wrongNumber(kind, number, works!);
      if (wrong) said.push({ code: 'INPUT_DOES_NOT_FIT', text: `${wrong.text} What you typed is not used here.`, link: trialPage(asked) });
      else inputs.push({ id: kind, kind, number, componentId: null, amount: null, missedMonth: null, paidBy: null, consent: null, enteredAt: start });
    }
    const result = personMonth({ ...trial.person, inputs }, trial.company, month, tellsFacts);
    const paidBefore = before?.get(person.id) ?? null;
    if (!result && !paidBefore) return null;
    if (!result) said.push({ code: 'NO_PAY_LINES', text: `${person.name} ${whyNotIn(person, month, tellsFacts)} in ${monthInWords(start)}, so there is no new pay.`, link: `/hr/employees/${person.id}?tab=salary` });
    else if ('problem' in result) said.push(result.problem.link.startsWith('/hr/payroll/runs/') ? { ...result.problem, link: trialPage(asked) } : result.problem);
    return { person, employedDays: works?.days ?? 0, takes: works ? numbersFor(works) : [], said, result: result && 'lines' in result ? result : null, before: paidBefore };
  };
  const people = loaded.filter((person) => !isPayHiddenFrom(user, person)).sort(byName).flatMap((person) => tryOut(person) ?? []);
  assertKnown(numbers, people);

  const results = people.flatMap(({ result }) => result ?? []);
  const paidBefore = people.flatMap((one) => one.before ?? []);
  return {
    month: asked,
    notes: companyNotes({ pfRegistered: setup?.pfRegistered ?? null, esiRegistered: setup?.esiRegistered ?? null }),
    hasRun: paidBefore.length > 0,
    employer: employerOf(results, setup?.pfSince ?? null, month, company.law),
    totals: { now: inTexts(together(results.map(({ lines }) => sumsOf(lines)))), before: paidBefore.length ? inTexts(together(paidBefore)) : null },
    people: people.map(shown),
  };
}

const trialPage = (month: string) => `/hr/payroll/trial?month=${month}`;

function shown({ person: { id, name, employeeCode }, employedDays, takes, said, result, before }: Tried): TrialPersonDto {
  const now = result && sumsOf(result.lines);
  return {
    employee: { id, name, employeeCode }, employedDays, takes, said,
    now: now && { ...inTexts(now), lines: result.lines.map(({ name: line, type, amount, detail }) => ({ name: line, type, amount: money(amount), detail })) },
    before: before && inTexts(before),
    difference: now && before && money(now.net.minus(before.net)),
    causes: now && before ? causesOf(before.lines, result.lines, 'in the run of before') : [],
  };
}

/** Somebody whose pay is hidden is refused like somebody who is not there. */
function assertKnown(numbers: WorkOutTrialDto['numbers'], people: readonly Tried[]): void {
  const ids = new Set(people.map(({ person }) => person.id));
  const isTwice = new Set(numbers.map(({ employeeId, kind }) => `${employeeId} ${kind}`)).size < numbers.length;
  if (isTwice || numbers.some(({ employeeId }) => !ids.has(employeeId))) throw refused('numbers', 'Load the page again.');
}

/** The payslips of the run of before, by the id of the person. Null without a run. */
async function loadBefore(tx: Tx, companyId: string, { start }: PayMonth): Promise<Map<string, Before> | null> {
  const run = await tx.payrollRun.findFirst({
    where: { companyId, periodYear: start.getUTCFullYear(), periodMonth: start.getUTCMonth() + 1, method: 'SIMPLE', ...RUN_OF_A_MONTH },
    select: { payslips: { select: { employeeId: true, gross: true, deductions: true, net: true, lines: { select: SLIP_LINE } } } },
  });
  return run && new Map(run.payslips.map(({ employeeId, lines, ...sums }) => [employeeId, { ...sums, lines: lines as SlipLine[] }]));
}

/** What the company pays on top of these payslips, by the same rules as in a run. */
function employerOf(results: readonly PersonMonth[], pfSince: Date | null, { end }: PayMonth, law: Parameters<typeof adminChargeOf>[2]): TrialDto['employer'] {
  // A column that a stored payslip leaves empty counts as nothing here as well.
  const part = companyPart(results.map(({ statutory }) => statutoryRow(statutory) as StatutoryRow), results.flatMap(({ lines }) => lines)) ?? NO_PART;
  const pfAdmin = pfSince && pfSince <= end ? adminChargeOf(addUp(results.map(({ statutory }) => statutory.pf?.wages ?? null)), [], law, end) : new Prisma.Decimal(0);
  return { ...part, pfAdmin: money(pfAdmin), total: money(addUp([part.total, pfAdmin])) };
}
