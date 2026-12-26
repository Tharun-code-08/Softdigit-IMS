import type { HrDueKind } from '@prisma/client';
import type { LawRow } from '../../hr-settings/law-values';
import { employedDays, type Employment } from '../month-pay';
import { monthsLater } from '../pay-months';
import { dueByLaw, esiDue, type EsiPart, pfDue, type PfPart, totalOf } from './due-amounts';
import { type Due, spanOf } from './due-kinds';
import { firstDay, fundDueOn, fundLines, type FundPart, incomeTaxDueOn, incomeTaxLines, type IncomeTaxPart, type KindOfPlace, ptLines, type PtPart, type TaxLine } from './tax-dues';

/** What each kind of due is made of, and who may hear of it. One rule about hidden pay for all of them. No database here. */

/** Of the payslips of approved runs. A due has only parts of its own kind. */
export type DueParts = { pf: PfPart[]; esi: EsiPart[]; pt: PtPart[]; fund: FundPart[]; income: IncomeTaxPart[] };
export const NO_PARTS = (): DueParts => ({ pf: [], esi: [], pt: [], fund: [], income: [] });

export type DueFacts = {
  due: Due;
  parts: DueParts;
  /** People with pay in its months that only the Owner sees. */
  owners: ReadonlySet<string>;
  /** A run of the Owner's pays one of its months, whatever became of that run. */
  hasOwnersRun: boolean;
  /** A run that others see too pays one of its months. */
  isShown: boolean;
  /** Its run was sent back: what was paid or filed is still there, and nothing is owed until it is approved again. */
  waits: boolean;
  /** Something was paid or filed for it: OWNER when only the Owner knows of that. */
  kept: 'ALL' | 'OWNER' | null;
};
export type LoadedDues = {
  law: LawRow[]; pfSince: Date | null; esiSince: Date | null;
  /** Of the new payroll. */
  firstMonth: Date | null;
  /** When the pay of somebody of the company was hidden last, of those who are hidden now. A payment from before can hold it. */
  hiddenSince: Date | null;
  /** When those work here whose pay is hidden now. */
  hidden: Employment[];
  kindOfPlace: KindOfPlace;
  /** By their id. */
  dues: ReadonlyMap<string, DueFacts>;
};

type Rule = {
  /** Since when the company is registered for it, null while it is not. Without this it is owed as soon as there is an amount. */
  since?: (loaded: LoadedDues) => Date | null;
  lines: (parts: DueParts, due: Due, loaded: LoadedDues) => TaxLine[];
  lastDay: (facts: DueFacts, loaded: LoadedDues) => Date | null;
};
const RULES: Record<HrDueKind, Rule> = {
  PF: { since: ({ pfSince }) => pfSince, lines: ({ pf }, { month }, { law }) => pfDue(pf, law, month), lastDay: ({ due }, { law }) => dueByLaw('PF', due.month, law) },
  ESI: { since: ({ esiSince }) => esiSince, lines: ({ esi }) => esiDue(esi), lastDay: ({ due }, { law }) => dueByLaw('ESI', due.month, law) },
  PROFESSIONAL_TAX: { lines: ({ pt }, { period }, { law, kindOfPlace }) => ptLines(pt, period, law, kindOfPlace), lastDay: (facts, loaded) => firstDay(linesOf(facts, loaded)) },
  WELFARE_FUND: { lines: ({ fund }) => fundLines(fund), lastDay: ({ due }, { law }) => fundDueOn(due.month, law) },
  INCOME_TAX: { lines: ({ income }) => incomeTaxLines(income), lastDay: ({ due }, { law }) => incomeTaxDueOn(due.month, law) },
};

export const linesOf = ({ due, parts, waits }: DueFacts, loaded: LoadedDues): TaxLine[] => (waits ? [] : RULES[due.kind].lines(parts, due, loaded));
export const lastDayOf = (facts: DueFacts, loaded: LoadedDues): Date | null => RULES[facts.due.kind].lastDay(facts, loaded);

/** The first month of the new payroll, when it lies inside the half-year of a professional tax: what was taken before it is in no run, and so not in the due. */
export function takenBefore({ kind, period }: Due, { firstMonth }: Pick<LoadedDues, 'firstMonth'>): Date | null {
  return kind === 'PROFESSIONAL_TAX' && firstMonth && firstMonth > period && firstMonth < monthsLater(period, 6) ? firstMonth : null;
}

const ofOthers = <T extends { isOwners: boolean }>(parts: readonly T[]): T[] => parts.filter(({ isOwners }) => !isOwners);
/** Without the people whom only the Owner sees. */
export const forOthers = ({ parts: { pf, esi, pt, fund, income }, ...facts }: DueFacts): DueFacts =>
  ({ ...facts, parts: { pf: ofOthers(pf), esi: ofOthers(esi), pt: ofOthers(pt), fund: ofOthers(fund), income: ofOthers(income) } });

/** What a person may hear of a due: nothing while only the Owner has it. */
export function factsFor(isOwner: boolean, loaded: LoadedDues, id: string): DueFacts | null {
  const facts = loaded.dues.get(id);
  if (!facts || !(facts.isShown || isOwner)) return null;
  const seen = isOwner ? facts : forOthers(facts);
  const { since } = RULES[facts.due.kind];
  if (since) {
    const registered = since(loaded);
    return registered && registered <= facts.due.month.end ? seen : null;
  }
  // That others owe nothing of it here says nothing to them about the people of the Owner.
  const isKept = facts.kept === 'ALL' || (isOwner && facts.kept !== null);
  return isKept || !totalOf(linesOf(seen, loaded)).isZero() ? seen : null;
}

/** What is paid for this due can hold pay that only the Owner knows. */
export const holdsOwnersPay = ({ owners, hasOwnersRun }: Pick<DueFacts, 'owners' | 'hasOwnersRun'>): boolean => owners.size > 0 || hasOwnersRun;
/** From before somebody was hidden who is hidden now, so their pay can be in it. It stays so when their payslip leaves the run. */
export const isFromBefore = (at: Date, hiddenSince: Date | null): boolean => hiddenSince !== null && at < hiddenSince;
/** Whether nobody but the Owner may know a payment. */
export const isOwnersPayment = ({ ownerOnly, enteredAt }: { ownerOnly: boolean; enteredAt: Date }, facts: DueFacts, { hiddenSince }: LoadedDues): boolean =>
  ownerOnly || isFromBefore(enteredAt, hiddenSince) || holdsOwnersPay(facts);
/**
 * Somebody hidden can be paid for with this due although no approved run has them. Whether a payment is also for them only the Owner
 * knows. In a half-year or a year one day of work is enough.
 */
export function asksWhose(isOwner: boolean, facts: DueFacts, { hidden }: LoadedDues): boolean {
  const span = spanOf(facts.due);
  return isOwner && !holdsOwnersPay(facts) && hidden.some((person) => employedDays(person, span));
}
