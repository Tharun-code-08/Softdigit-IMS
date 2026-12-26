import type { LawRow } from '../../hr-settings/law-values';
import { dueByLaw, type DueLine, esiDue, type EsiPart, pfDue, type PfPart, totalOf } from './due-amounts';
import type { Due, DueKind } from './due-kinds';

/** What each kind of due is made of, and who may hear of it. One rule about hidden pay for all of them. No database here. */

/** Of the payslips of approved runs. A due has only parts of its own kind. */
export type DueParts = { pf: PfPart[]; esi: EsiPart[] };
export const NO_PARTS = (): DueParts => ({ pf: [], esi: [] });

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
};
export type LoadedDues = {
  law: LawRow[]; pfSince: Date | null; esiSince: Date | null;
  /** When the pay of somebody of the company was hidden last, of those who are hidden now. A payment from before can hold it. */
  hiddenSince: Date | null;
  /** By their id. */
  dues: ReadonlyMap<string, DueFacts>;
};

type Rule = {
  /** Since when the company is registered. Null: it owes none. */
  since: (loaded: LoadedDues) => Date | null;
  lines: (parts: DueParts, due: Due, loaded: LoadedDues) => DueLine[];
  lastDay: (due: Due, loaded: LoadedDues) => Date | null;
};
const RULES: Record<DueKind, Rule> = {
  PF: { since: ({ pfSince }) => pfSince, lines: ({ pf }, { month }, { law }) => pfDue(pf, law, month), lastDay: ({ month }, { law }) => dueByLaw('PF', month, law) },
  ESI: { since: ({ esiSince }) => esiSince, lines: ({ esi }) => esiDue(esi), lastDay: ({ month }, { law }) => dueByLaw('ESI', month, law) },
};

export const linesOf = ({ due, parts, waits }: DueFacts, loaded: LoadedDues): DueLine[] => (waits ? [] : RULES[due.kind].lines(parts, due, loaded));
export const lastDayOf = ({ due }: DueFacts, loaded: LoadedDues): Date | null => RULES[due.kind].lastDay(due, loaded);

const ofOthers = <T extends { isOwners: boolean }>(parts: readonly T[]): T[] => parts.filter(({ isOwners }) => !isOwners);
/** Without the people whom only the Owner sees. */
export const forOthers = (facts: DueFacts): DueFacts => ({ ...facts, parts: { pf: ofOthers(facts.parts.pf), esi: ofOthers(facts.parts.esi) } });

/** What a person may hear of a due: nothing while only the Owner has it. */
export function factsFor(isOwner: boolean, loaded: LoadedDues, id: string): DueFacts | null {
  const facts = loaded.dues.get(id);
  if (!facts || !(facts.isShown || isOwner)) return null;
  const since = RULES[facts.due.kind].since(loaded);
  if (!since || since > facts.due.month.end) return null;
  return isOwner ? facts : forOthers(facts);
}

/** What is paid for this due can hold pay that only the Owner knows. */
export const holdsOwnersPay = ({ owners, hasOwnersRun }: Pick<DueFacts, 'owners' | 'hasOwnersRun'>): boolean => owners.size > 0 || hasOwnersRun;
/** From before somebody was hidden who is hidden now, so their pay can be in it. It stays so when their payslip leaves the run. */
export const isFromBefore = (at: Date, hiddenSince: Date | null): boolean => hiddenSince !== null && at < hiddenSince;
/** Whether nobody but the Owner may know a payment. */
export const isOwnersPayment = ({ ownerOnly, enteredAt }: { ownerOnly: boolean; enteredAt: Date }, facts: DueFacts, { hiddenSince }: LoadedDues): boolean =>
  ownerOnly || isFromBefore(enteredAt, hiddenSince) || holdsOwnersPay(facts);
/** The amount that others than the Owner see as due. */
export const amountForOthers = (facts: DueFacts, loaded: LoadedDues) => totalOf(linesOf(forOthers(facts), loaded));
