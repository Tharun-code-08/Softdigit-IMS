import type { HrDueKind, Prisma } from '@prisma/client';
import type { LawRow } from '../../hr-settings/law-values';
import { employedDays, type Employment } from '../month-pay';
import { formatDay } from '../pay-lines';
import { monthsLater } from '../pay-months';
import { type ByDay, dueByLaw, type DueState, esiDue, type EsiPart, openDay, pfDue, type PfPart, totalOf } from './due-amounts';
import { type Due, DUE_KINDS, spanOf } from './due-kinds';
import { fundDueOn, fundLines, type FundPart, incomeTaxDueOn, incomeTaxLines, type IncomeTaxPart, type KindOfPlace, ptLines, type PtPart, type TaxLine } from './tax-dues';

/** What each kind of due is made of, and who may hear of it. One rule about hidden pay for all of them. No database here. */

/** Of the payslips of approved runs. A due has only parts of its own kind. */
export type DueParts = { pf: PfPart[]; esi: EsiPart[]; pt: PtPart[]; fund: FundPart[]; income: IncomeTaxPart[] };
export const NO_PARTS = (): DueParts => ({ pf: [], esi: [], pt: [], fund: [], income: [] });

/** Who knows of something: everybody who may read dues, or the Owner alone. Null: there is nothing. */
export type Known = 'ALL' | 'OWNER' | null;
export const knownWith = (before: Known, ownerOnly: boolean): Known => (before === 'ALL' || !ownerOnly ? 'ALL' : 'OWNER');
export const isKnown = (isOwner: boolean, known: Known): boolean => known === 'ALL' || (isOwner && known !== null);

/** What a run carries of the admin charge, or with an entry what stands in that. `shopId`: where it counts. */
export type Charge = { isOwners: boolean; isBooked: boolean; amount: Prisma.Decimal; shopId: string | null };
/** As it is loaded. What of it a person may hear, and whether it waits for them, says factsFor. */
export type StoredDue = {
  due: Due;
  parts: DueParts;
  /** People with pay in its months that only the Owner sees. */
  owners: ReadonlySet<string>;
  /** A run of the Owner's pays one of its months, whatever became of that run. */
  hasOwnersRun: boolean;
  /** A run that others see too pays one of its months. */
  isShown: boolean;
  /** A run that pays its period is approved. */
  approved: Known;
  /** A run of one of its salary months is a draft or in review. */
  open: Known;
  /** Something was paid or filed for it. */
  kept: Known;
  /** Of PF: what the approved runs of its month carry of the admin charge. */
  charges?: Charge[];
};
/** `waits`: what was paid or filed is there, and its run was sent back, so nothing is owed until that is approved again. */
export type DueFacts = StoredDue & { waits: boolean };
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
  dues: ReadonlyMap<string, StoredDue>;
};

type Rule = {
  /** Since when the company is registered for it, null while it is not. Without this it is owed as soon as there is an amount. */
  since?: (loaded: LoadedDues) => Date | null;
  lines: (parts: DueParts, due: Due, loaded: LoadedDues) => TaxLine[];
  /** Of a line that has none of its own. */
  lastDay: (due: Due, loaded: LoadedDues) => Date | null;
};
const RULES: Record<HrDueKind, Rule> = {
  PF: { since: ({ pfSince }) => pfSince, lines: ({ pf }, { month }, { law }) => pfDue(pf, law, month), lastDay: ({ month }, { law }) => dueByLaw('PF', month, law) },
  ESI: { since: ({ esiSince }) => esiSince, lines: ({ esi }) => esiDue(esi), lastDay: ({ month }, { law }) => dueByLaw('ESI', month, law) },
  PROFESSIONAL_TAX: { lines: ({ pt }, { period }, { law, kindOfPlace }) => ptLines(pt, period, law, kindOfPlace), lastDay: () => null },
  WELFARE_FUND: { lines: ({ fund }) => fundLines(fund), lastDay: ({ month }, { law }) => fundDueOn(month, law) },
  INCOME_TAX: { lines: ({ income }) => incomeTaxLines(income), lastDay: ({ month }, { law }) => incomeTaxDueOn(month, law) },
};

export const linesOf = ({ due, parts, waits }: DueFacts, loaded: LoadedDues): TaxLine[] => (waits ? [] : RULES[due.kind].lines(parts, due, loaded));
export type LastDays = { byDay: ByDay; byLaw: Date | null; dueOn: Date | null };
/**
 * Until when a due has to be paid. By the law each line can have its own day, and the one of the due is the first that is still open. A
 * day that somebody has moved is for the whole due, whatever the days of its lines are. `paid`: 0 for whoever may not know it.
 */
export function lastDaysOf(facts: DueFacts, loaded: LoadedDues, paid: Prisma.Decimal, moved: Date | null = null): LastDays {
  const usual = RULES[facts.due.kind].lastDay(facts.due, loaded);
  const lines = linesOf(facts, loaded).map(({ amount, dueOn }) => ({ amount, day: dueOn ?? usual }));
  const byLaw = openDay(lines, paid) ?? usual;
  return { byDay: moved ? lines.map(({ amount }) => ({ amount, day: moved })) : lines, byLaw, dueOn: moved ?? byLaw };
}

type Listed = { kind: HrDueKind; month: string; dueOn: string | null; state: DueState | null; waits: boolean; payments: readonly unknown[] | null };
/** After so many days a due whose payments somebody may not know does not stand among the current ones any more. */
const LONG_OVER = 31;
/**
 * As the page lists them: what is still to pay by its last day, without a known one last, and then what is paid, the newest first. Whoever
 * may not know the payments has no word about them from the order: only the day decides whether such a due stands with the current ones.
 */
export function inOrder<T extends Listed>(dues: readonly T[], today: Date): T[] {
  const border = formatDay(new Date(today.getTime() - LONG_OVER * 86_400_000));
  const byKind = (a: T, b: T) => DUE_KINDS.indexOf(a.kind) - DUE_KINDS.indexOf(b.kind);
  const isBehind = ({ state, payments, waits, dueOn }: T) => state === 'PAID' || (payments === null && !waits && dueOn !== null && dueOn < border);
  // This sign comes after every digit.
  const dayOf = ({ dueOn }: T) => dueOn ?? '~';
  const compare = (a: string, b: string) => (a < b ? -1 : a > b ? 1 : 0);
  return [
    ...dues.filter((due) => !isBehind(due)).sort((a, b) => compare(dayOf(a), dayOf(b)) || compare(a.month, b.month) || byKind(a, b)),
    ...dues.filter(isBehind).sort((a, b) => compare(b.month, a.month) || byKind(a, b)),
  ];
}

/** The first month of the new payroll, when it lies inside the half-year of a professional tax: what was taken before it is in no run, and so not in the due. */
export function takenBefore({ kind, period }: Due, { firstMonth }: Pick<LoadedDues, 'firstMonth'>): Date | null {
  return kind === 'PROFESSIONAL_TAX' && firstMonth && firstMonth > period && firstMonth < monthsLater(period, 6) ? firstMonth : null;
}

const ofOthers = <T extends { isOwners: boolean }>(parts: readonly T[]): T[] => parts.filter(({ isOwners }) => !isOwners);
/** Without the people whom only the Owner sees. */
const forOthers = ({ parts: { pf, esi, pt, fund, income }, charges, ...facts }: StoredDue): StoredDue =>
  ({ ...facts, ...(charges && { charges: ofOthers(charges) }), parts: { pf: ofOthers(pf), esi: ofOthers(esi), pt: ofOthers(pt), fund: ofOthers(fund), income: ofOthers(income) } });

/** What a person may hear of a due: nothing while only the Owner has it. */
export function factsFor(isOwner: boolean, loaded: LoadedDues, id: string): DueFacts | null {
  const stored = loaded.dues.get(id);
  if (!stored || !(stored.isShown || isOwner)) return null;
  const seen = isOwner ? stored : forOthers(stored);
  const { due, approved, open } = stored;
  const { since, lines } = RULES[due.kind];
  const isNothing = totalOf(lines(seen.parts, due, loaded)).isZero();
  const isKept = isKnown(isOwner, stored.kept);
  // With every run of its months approved, nothing is what is owed. While one is open, that is not said yet.
  const facts = { ...seen, waits: isKept && (!isKnown(isOwner, approved) || (isNothing && isKnown(isOwner, open))) };
  if (since) {
    const registered = since(loaded);
    return registered && registered <= due.month.end ? facts : null;
  }
  // That others owe nothing of it here says nothing to them about the people of the Owner.
  return isKept || !isNothing ? facts : null;
}

/** What is paid for this due can hold pay that only the Owner knows. */
export const holdsOwnersPay = ({ owners, hasOwnersRun }: Pick<DueFacts, 'owners' | 'hasOwnersRun'>): boolean => owners.size > 0 || hasOwnersRun;
/** From before somebody was hidden who is hidden now, so their pay can be in it. It stays so when their payslip leaves the run. */
export const isFromBefore = (at: Date, hiddenSince: Date | null): boolean => hiddenSince !== null && at < hiddenSince;
/** Whether nobody but the Owner may know a payment. */
export const isOwnersPayment = ({ ownerOnly, enteredAt }: { ownerOnly: boolean; enteredAt: Date }, facts: DueFacts, { hiddenSince }: LoadedDues): boolean =>
  ownerOnly || isFromBefore(enteredAt, hiddenSince) || holdsOwnersPay(facts);
type Payment = { amount: Prisma.Decimal; ownerOnly: boolean; enteredAt: Date; takenBackAt: Date | null };
/** What a person sees of the payments of a due. `shown`: null when they may not know them, and then `paid` is 0. */
export function paymentsFor<T extends Payment>(isOwner: boolean, payments: readonly T[], facts: DueFacts, loaded: LoadedDues): { shown: T[] | null; paid: Prisma.Decimal } {
  const isOwners = (payment: T) => isOwnersPayment(payment, facts, loaded);
  // What the Owner has taken back counts for nobody, and others hear nothing of it.
  const own = payments.filter((payment) => isOwner || !payment.takenBackAt || !isOwners(payment));
  // From a payment of the whole amount anybody could work out what is hidden.
  const isSeen = isOwner || !(holdsOwnersPay(facts) || own.some(isOwners));
  return { shown: isSeen ? own : null, paid: totalOf(isSeen ? own.filter(({ takenBackAt }) => !takenBackAt) : []) };
}
/**
 * Somebody hidden can be paid for with this due although no approved run has them. Whether a payment is also for them only the Owner
 * knows. In a half-year or a year one day of work is enough.
 */
export function asksWhose(isOwner: boolean, facts: DueFacts, { hidden }: LoadedDues): boolean {
  const span = spanOf(facts.due);
  return isOwner && !holdsOwnersPay(facts) && hidden.some((person) => employedDays(person, span));
}
