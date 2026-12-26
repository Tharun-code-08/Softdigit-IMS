import { Prisma } from '@prisma/client';
import { monthOf } from '../month-pay';
import type { PricedEntry } from '../pay-amounts';
import { formatDay, parseDay } from '../pay-lines';
import { monthStart, monthText } from '../pay-months';
import { statutoryRow } from './company-part';
import { bookedOf, type DebtRow, debtsOf, finishedPay, leftOverOf } from './finished';
import { calcHash, type MonthLine } from './month-lines';
import { esiFrom, IN_BOTH, personWith, REGISTERED } from './month.testing';
import type { StoredSlip } from './old-month';
import { type MonthPerson, ptIncomeOf, taxableOf } from './person-month';
import { type OtherFacts, otherRun } from './other-run';
import { personRun, type RunCompany, type RunInput, type RunPerson, type Slip } from './person-run';
import type { MonthInput } from './typed-inputs';
import type { Away, FinishedRun } from './whose-months';

/** The runs of several months for one person, as the server stores what comes of them. Months are written as 2026-11, moments as days. */

type Stored = StoredSlip & { taxes: Slip['statutory'][number]['taxes']; earnings: MonthLine[] };
type Row = DebtRow & { runId: string | null };
export type Told = {
  entries?: PricedEntry[]; more?: Partial<MonthPerson>; isHidden?: boolean; away?: Away[]; addedIn?: string;
  company?: Partial<RunCompany>;
};

type Other = Partial<Omit<OtherFacts, 'typed'>> & { type: 'LEAVER' | 'EXTRA'; lastDay?: string; ownerOnly?: boolean; typed?: MonthInput[] };

let ids = 0;
const newId = () => `id ${String((ids += 1)).padStart(6, '0')}`;

export class Runs {
  entries: PricedEntry[];
  more: Partial<MonthPerson>;
  isHidden: boolean;
  away: Away[];
  typed: RunInput[] = [];
  slips: Stored[] = [];
  debts: Row[] = [];
  finished: FinishedRun[] = [];
  /** The months that drafts of the Owner's keep a place for. */
  ownersDrafts: string[] = [];

  constructor(readonly told: Told) {
    this.entries = told.entries ?? [];
    this.more = told.more ?? {};
    this.isHidden = told.isHidden ?? false;
    this.away = told.away ?? [];
  }

  /** Types something for a month. A number takes the place of the one before. */
  type(month: string, input: MonthInput, reason = 'As told'): this {
    if (input.number) this.typed = this.typed.filter((one) => !(one.kind === input.kind && monthText(one.month) === month));
    this.typed.push({ ...input, month: monthStart(month), reason });
    return this;
  }
  takeOut(month: string, kind: MonthInput['kind']): this {
    this.typed = this.typed.filter((one) => !(one.kind === kind && monthText(one.month) === month));
    return this;
  }
  advance(id: string, amount: number, monthlyCut: number, firstCut: string, more: Partial<Row> = {}): this {
    this.debts.push({ id, runId: null, kind: 'ADVANCE', month: null, componentId: null, amount: new Prisma.Decimal(amount), givenOn: parseDay('2026-11-03'), monthlyCut: new Prisma.Decimal(monthlyCut), firstCut: monthStart(firstCut), skipped: [], parts: null, ownerOnly: false, payments: [], ...more });
    return this;
  }

  /** As the server knows the person for a run that is no part of what it reads. `before`: only what was finished until then. */
  person(month: string, runId: string | null, before?: number): RunPerson {
    const isOther = (id: string) => id !== runId && (before === undefined || this.finished.findIndex((run) => run.id === id) < before);
    const slips = this.slips.filter(({ run }) => isOther(run.id));
    const rows = this.debts.filter((row) => !row.runId || isOther(row.runId));
    const start = monthStart(month);
    const held = this.slips.filter(({ holdsMonth }) => holdsMonth).map((slip) => ({ month: slip.month, runId: slip.run.id, ownerOnly: slip.run.ownerOnly }));
    const taken = held.find((one) => monthText(one.month) === month);
    const finishedRuns = this.finished.filter(({ id }) => isOther(id));
    const base = personWith(this.entries, this.typed.filter((one) => monthText(one.month) === month), { ...IN_BOTH, esiCovers: [esiFrom('2026-10', 'IN')], ...this.more });
    const paidLater = slips.flatMap(({ lines }) => lines.flatMap(({ detail }) => { const one = detail as { of: string; date: string } | null; return one?.of === 'DAY_OFF' ? [one.date] : []; }));
    return {
      ...base, paidLater, ...debtsOf(rows.filter(({ ownerOnly }) => !ownerOnly || this.isHidden), slips), finished: finishedPay(slips),
      finishedTax: slips.filter(({ holdsMonth }) => holdsMonth).map((slip) => ({ month: slip.month, ptIncome: ptIncomeOf(slip.earnings), taxablePay: taxableOf(slip.earnings), tax: slip.taxes.professionalTax, taxBefore: slip.taxes.professionalTaxBefore })),
      typed: this.typed, entries: this.entries, slips, booked: bookedOf(rows), away: this.away, addedIn: this.told.addedIn ? monthStart(this.told.addedIn) : null,
      held: held.filter((one) => one.runId !== runId).map((one) => ({ ...one, isLater: !isOther(one.runId) })), ownersDrafts: this.ownersDrafts.map(monthStart),
      whose: {
        isHidden: this.isHidden, taken: taken && { runId: taken.runId, ownerOnly: taken.ownerOnly },
        isLastWay: !this.isHidden && this.ownersDrafts.includes(month) && finishedRuns.some((run) => !run.ownerOnly && run.month.getTime() === start.getTime()),
      },
    };
  }
  company(runId: string | null, before?: number): RunCompany {
    return { ...REGISTERED, firstMonth: monthStart('2026-11'), mostPeople: new Map(), days: new Map(), finishedRuns: this.finished.filter((run, at) => run.id !== runId && (before === undefined || at < before)), ...this.told.company };
  }

  /** What a run brings now. `id`: of one that is finished already, which reads nothing of itself and of later ones. */
  calculate(month: string, { ownerOnly = false, id = null, tellsFacts = true }: { ownerOnly?: boolean; id?: string | null; tellsFacts?: boolean } = {}) {
    const at = id === null ? undefined : this.finished.findIndex((run) => run.id === id);
    return personRun(this.person(month, id, at), this.company(id, at), { id, month: monthOf(monthStart(month)), ownerOnly }, tellsFacts);
  }

  /** What a leaver or an extra run brings now. `typed`: for this run alone. */
  calculateOther(month: string, { type, lastDay, ownerOnly = false, typed = [], ...facts }: Other, isOwner = false) {
    const told: OtherFacts = { isLeavePaid: false, leaveBefore: null, elsewhere: [], ...facts, typed: typed.map((input) => ({ ...input, month: monthStart(month), reason: 'As told' })) };
    return otherRun(this.person(month, null), this.company(null), { id: 'other', month: { ...monthOf(monthStart(month)), ownRunId: 'other' }, ownerOnly, type, lastDay: lastDay ? parseDay(lastDay) : null }, told, true, isOwner);
  }
  finishOther(month: string, reviewedOn: string, other: Other): Slip[] {
    return this.store(this.calculateOther(month, other), { id: newId(), ownerOnly: other.ownerOnly ?? false, reviewedOn, approvedOn: reviewedOn });
  }

  /** Sends a run for review and approves it. Without `approvedOn` it is only in review. Answers the payslips of the person. */
  finish(month: string, reviewedOn: string, { ownerOnly = false, approvedOn = reviewedOn, id = newId() }: { ownerOnly?: boolean; approvedOn?: string | null; id?: string } = {}): Slip[] {
    const slips = this.store(this.calculate(month, { ownerOnly }), { id, ownerOnly, reviewedOn, approvedOn });
    this.finished.push({ id, month: monthStart(month), ownerOnly });
    return slips;
  }

  private store(result: ReturnType<typeof personRun>, { id, ownerOnly, reviewedOn, approvedOn }: { id: string; ownerOnly: boolean; reviewedOn: string; approvedOn: string | null }): Slip[] {
    if (result && 'problem' in result) throw new Error(result.problem.text);
    const slips = result?.slips ?? [];
    // After everything that was typed on the day.
    const late = (day: string) => new Date(parseDay(day).getTime() + 86_000_000);
    const run = { id, ownerOnly, reviewedAt: late(reviewedOn), approvedAt: approvedOn ? late(approvedOn) : null };
    for (const slip of slips) {
      if (slip.holdsMonth && this.slips.some((one) => one.holdsMonth && one.month.getTime() === slip.month.getTime())) throw new Error(`${monthText(slip.month)} is held twice`);
    }
    const rows = leftOverOf(slips).map((left): Row => ({ ...NO_PLAN, id: newId(), runId: id, ownerOnly, payments: [], kind: left.kind, month: left.month, amount: left.amount, componentId: left.kind === 'OTHER' ? left.componentId : null, parts: left.kind === 'OVERPAID' ? left.parts : null }));
    this.debts.push(...rows);
    this.slips.push(...slips.map((slip): Stored => ({
      month: slip.month, holdsMonth: slip.holdsMonth, run, taxes: slip.statutory.find((one) => one.month.getTime() === slip.month.getTime())?.taxes ?? NO_TAX, earnings: slip.lines.filter(({ type }) => type === 'EARNING'),
      statutory: slip.statutory.map((one) => ({ ...NO_ROW, ...statutoryRow(one), month: one.month })) as StoredSlip['statutory'],
      lines: slip.lines.map((line) => {
        const { detail } = line;
        const owedId = detail?.of === 'OVERPAID' && detail.found ? rows.find((row) => row.kind === 'OVERPAID' && monthText(row.month!) === detail.month)!.id : line.owedId;
        return { ...line, owedId, month: line.month ?? null, detail: detail as unknown as Prisma.JsonValue };
      }),
    })));
    return slips;
  }
  /** The newest run goes back to draft, with everything that it booked. */
  sendBack(id: string): void {
    this.finished = this.finished.filter((run) => run.id !== id);
    this.slips = this.slips.filter(({ run }) => run.id !== id);
    this.debts = this.debts.filter(({ runId }) => runId !== id);
  }
}

const NO_PLAN = { givenOn: null, monthlyCut: null, firstCut: null, skipped: [] };
const ZERO = new Prisma.Decimal(0);
const NO_TAX = { professionalTax: ZERO, professionalTaxBefore: ZERO, welfareEmployee: ZERO, welfareEmployer: ZERO };
const NO_ROW = {
  pfCover: null, pfEmployeeOn: null, pfEmployerOn: null, pfWages: null, pensionWages: null, insuranceWages: null, pfEmployee: null, pension: null, pfEmployer: null, insurance: null,
  esiWages: null, esiEmployee: null, esiEmployer: null,
};

/** As the server compares payslips. */
export const hashOf = (slips: readonly Slip[]): string[] => slips.map((slip) => calcHash({ DAYS_FROM: 'TYPED' }, slip.lines, slip.statutory, { month: monthText(slip.month), holdsMonth: slip.holdsMonth }));
export const netOf = ({ lines }: Pick<Slip, 'lines'>): string => lines.reduce((all, { type, amount }) => (type === 'EARNING' ? all.plus(amount) : all.minus(amount)), ZERO).toFixed(2);
/** "2026-11 1570.00" for each payslip. */
export const netsOf = (slips: readonly Slip[]): string[] => slips.map((slip) => `${formatDay(slip.month).slice(0, 7)} ${netOf(slip)}`);
/** "Basic pay 18000.00" for each line. */
export const linesOf = (slips: readonly Slip[]): string[] => slips.flatMap(({ lines }) => lines.map(({ name, amount }) => `${name} ${amount.toFixed(2)}`));
