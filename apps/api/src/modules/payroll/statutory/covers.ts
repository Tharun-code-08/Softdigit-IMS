import { ConflictException } from '@nestjs/common';
import { type HrEsiCover, type HrEsiCoverKind, type HrPfBase, type HrPfCover, type HrPfCoverKind, Prisma } from '@prisma/client';
import { roundMoney } from '../../../common/utils/money';
import { lawOn, TAMIL_NADU, type LawRow } from '../../hr-settings/law-values';
import { who } from '../../hr-setup-list/setup-lines';
import { inWords, refused } from '../../hr-setup/refusals';
import { workingPeriod, type Employment } from '../../hr-setup/roster-day';
import { pricedLines, type Parts, type PricedEntry, type PricedLine, type PricedPart } from '../pay-amounts';
import { dayAfter, dayBefore } from '../pay-lines';
import { halfYearEnd, halfYearStart, monthsLater } from '../pay-months';
import { wholeMonth, withoutKind } from './wages';

/**
 * Who is in PF and in ESI, by month: what the server proposes, when HR is asked, and what HR may choose. No database here.
 * Only the pay of a whole month counts, so nobody goes in or out because of a short one. A month is its first day, October
 * 2026 at the earliest. For all of them the law table says what is asked here, except the ESI limit: that one it knows only
 * from 21 November 2026 on.
 */
export type PfLine = Pick<HrPfCover, 'month' | 'cover' | 'employeeOn' | 'employerOn' | 'proposed'>;
export type EsiLine = Pick<HrEsiCover, 'month' | 'cover' | 'until' | 'proposed'>;
export type CoverPerson = Employment & {
  dateOfBirth: Date | null;
  disabilityFrom: Date | null;
  notPaidFrom: Date | null;
  entries: PricedEntry[];
  pf: PfLine[];
  esi: EsiLine[];
};
/** `pfSince`, `esiSince`: null while the company is not registered. */
export type CoverCompany = { parts: Parts; law: readonly LawRow[]; pfSince: Date | null; esiSince: Date | null };

/**
 * `cover` is null when the server cannot say it, and HR has to; `asksBefore`: because that depends on whether the person was in
 * before. `until` comes only with UNTIL_PERIOD_END.
 */
export type Proposal<K> = { cover: K | null; until: Date | null; why: string; asksBefore?: true };
export type Open<K> = Proposal<K> & { month: Date };

const propose = <K>(cover: K, why: string, until: Date | null = null): Proposal<K> => ({ cover, until, why });
const ask = (why: string): Proposal<never> => ({ cover: null, until: null, why });
const askBefore = (why: string): Proposal<never> => ({ ...ask(why), asksBefore: true });
export const later = (a: Date, b: Date | null): Date => (b && b > a ? b : a);
const isIn = (month: Date, day: Date | null): boolean => !!day && day >= month && day < monthsLater(month, 1);
/** Each day once, the earliest first. */
const inOrder = (days: (Date | null)[]): Date[] => [...new Set(days.flatMap((day) => day?.getTime() ?? []))].sort((a, b) => a - b).map((time) => new Date(time));

// ── What counts on a day ──────────────────────────────────────────────────────────────────────────────────────────────

type Scheme = 'PF' | 'ESI';
type PayDay = {
  day: Date;
  hasPay: boolean;
  partsWithoutKind: PricedPart[];
  /** What counts, and the most with which somebody is still in. Null: nobody can say. */
  wages: Prisma.Decimal | null;
  limit: number | null;
};

const hasDisability = ({ disabilityFrom }: CoverPerson, day: Date): boolean => !!disabilityFrom && disabilityFrom <= day;

function limitOn(scheme: Scheme, person: CoverPerson, law: readonly LawRow[], day: Date): number | null {
  if (scheme === 'PF') return lawOn(law, 'PF_CEILING', TAMIL_NADU, day)?.monthly ?? null;
  const ceiling = lawOn(law, 'ESI_CEILING', TAMIL_NADU, day);
  return ceiling && (hasDisability(person, day) ? ceiling.withDisability : ceiling.monthly);
}

function payDay(scheme: Scheme, person: CoverPerson, { parts, law }: CoverCompany, lines: readonly PricedLine[], day: Date): PayDay {
  const full = wholeMonth(lines, parts, law, day);
  return {
    day, hasPay: full !== 'NO_PAY', partsWithoutKind: full === 'NO_KIND' ? withoutKind(lines, parts, day) : [],
    wages: typeof full === 'string' ? null : full.wages, limit: limitOn(scheme, person, law, day),
  };
}
const isWithin = ({ wages, limit }: PayDay): boolean | null => (wages && limit !== null ? wages.lte(limit) : null);

/**
 * The days from `from` to `to` on which the pay, the law or the limit can change: the first day of the person here since the
 * company was registered, and each later one. Between two of them everything stays, so a day too many does no harm. With
 * `typedBefore`: with the pay as it was known before that day.
 */
function daysOf(scheme: Scheme, person: CoverPerson, company: CoverCompany, from: Date, to: Date, typedBefore?: Date): PayDay[] {
  const since = scheme === 'PF' ? company.pfSince : company.esiSince;
  const works = since && workingPeriod(person, later(from, since), to);
  if (!works) return [];
  const lines = pricedLines(person.entries, typedBefore);
  const changes = [
    works.first, person.disabilityFrom, ...company.law.map(({ validFrom }) => validFrom),
    ...lines.flatMap(({ effectiveFrom, effectiveTo }) => [effectiveFrom, effectiveTo && dayAfter(effectiveTo)]),
  ];
  return inOrder(changes).filter((day) => day >= works.first && day <= works.last!).map((day) => payDay(scheme, person, company, lines, day));
}

/** The days with pay that decide about a month. None: there is nothing to decide. */
function decidingDays(scheme: Scheme, person: CoverPerson, company: CoverCompany, month: Date): PayDay[] {
  if (person.notPaidFrom && person.notPaidFrom <= month) return [];
  return daysOf(scheme, person, company, month, dayBefore(monthsLater(month, 1))).filter(({ hasPay }) => hasPay);
}

/** The days on which something was typed about the pay. */
const typedDays = ({ entries }: CoverPerson): Date[] => inOrder(entries.flatMap((entry) => [entry.typedOn, entry.endTypedOn, entry.voidedOn]));

const MONEY = new Intl.NumberFormat('en-IN', { minimumFractionDigits: 2, maximumFractionDigits: 2 });
/** ₹18,000 and ₹25,000.50 */
export const rupees = (amount: Prisma.Decimal | number): string => `₹${MONEY.format(roundMoney(new Prisma.Decimal(amount)).toNumber()).replace('.00', '')}`;
/** For a day on which both are known: "₹18,000 a month counts, at most ₹21,000" */
const counted = (day: PayDay): string => `${rupees(day.wages!)} a month counts, ${isWithin(day) ? 'at most' : 'more than'} ${rupees(day.limit!)}`;
const countedForEsi = (person: CoverPerson, day: PayDay): string => `${counted(day)}${hasDisability(person, day.day) ? ', the limit with a disability' : ''}`;

/** What HR has to do first when a part of the pay has no kind yet. */
function kindMissing(days: PayDay[]): Proposal<never> | null {
  const parts = [...new Set(days.flatMap(({ partsWithoutKind }) => partsWithoutKind))];
  return parts.length ? ask(`${who(parts, 'has', 'have')} no kind yet, so nobody can say which wages count. Set it under Pay parts first.`) : null;
}

// ── The cover of a month ──────────────────────────────────────────────────────────────────────────────────────────────

/** The newest one up to the month. The first one holds for every month before it too, so a start that moves asks nobody again. */
export function lineOf<T extends { month: Date }>(covers: readonly T[], month: Date): T | null {
  const oldestFirst = [...covers].sort((a, b) => a.month.getTime() - b.month.getTime());
  return oldestFirst.filter((cover) => cover.month <= month).at(-1) ?? oldestFirst[0] ?? null;
}

export const pfIn = (covers: readonly PfLine[], month: Date): PfLine | null => lineOf(covers, month);

/** Whoever was in until the end of a half-year is out after it. */
export function esiIn(covers: readonly EsiLine[], month: Date): { cover: HrEsiCoverKind; until: Date | null } | null {
  const line = lineOf(covers, month);
  if (!line) return null;
  return line.until && line.until < month ? { cover: 'OUT', until: null } : { cover: line.cover, until: line.until };
}

/**
 * Whether the person came in this very month, before somebody entered a raise: HR has said that they are in, and on a day that
 * was over by then their wages were known to be within the limit. Pay that is put right by its first day brings nobody in.
 */
function cameIn(scheme: Scheme, person: CoverPerson, company: CoverCompany, month: Date): boolean {
  const covers: readonly { month: Date; cover: string }[] = scheme === 'PF' ? person.pf : person.esi;
  if (!covers.some((line) => line.month.getTime() === month.getTime() && line.cover !== 'OUT')) return false;
  const lastDay = dayBefore(monthsLater(month, 1));
  return typedDays(person).some((typed) => daysOf(scheme, person, company, month, typed > lastDay ? lastDay : dayBefore(typed), typed).some(isWithin));
}

// ── What the server proposes ──────────────────────────────────────────────────────────────────────────────────────────

/** The birthday on which pension ends, null without a date of birth, and the age of it. */
function pensionEnd({ dateOfBirth: born }: CoverPerson, { law }: CoverCompany, month: Date): { age: number; day: Date | null } {
  const { untilAge: age } = lawOn(law, 'PF_PENSION', TAMIL_NADU, month)!;
  return { age, day: born && new Date(Date.UTC(born.getUTCFullYear() + age, born.getUTCMonth(), born.getUTCDate())) };
}

/** Null: there is nothing to decide. */
export function pfProposal(person: CoverPerson, company: CoverCompany, month: Date): Proposal<HrPfCoverKind> | null {
  const days = decidingDays('PF', person, company, month);
  if (!days.length) return null;
  const missing = kindMissing(days);
  if (missing) return missing;

  const earlier = pfIn(person.pf.filter((line) => line.month < month), month);
  const isMember = !!earlier && earlier.cover !== 'OUT';
  const low = days.filter(isWithin).at(-1);
  if (!isMember && !low) {
    const above = counted(days.at(-1)!);
    const wasNeverIn = earlier && !cameIn('PF', person, company, month);
    return wasNeverIn ? propose('OUT', `${above}, and this person was never in PF.`) : askBefore(`${above}. Whoever was in PF before, here or elsewhere, stays in. Say whether this person was.`);
  }

  const cover = isMember ? earlier.cover : 'PF_AND_PENSION';
  const why = isMember ? 'Is in PF, and stays in.' : `${counted(low!)}.`;
  if (cover !== 'PF_AND_PENSION') return propose(cover, why);
  const { age, day } = pensionEnd(person, company, month);
  if (!day) return propose(cover, `${why} No date of birth is saved. Pension ends at ${age}.`);
  if (day < month) return propose('PF_ONLY', `${age} since ${inWords(day)}, so pension has ended.`);
  if (isIn(month, day)) return ask(`${age} on ${inWords(day)}. Pension ends then: say whether it still counts for this month.`);
  return propose(cover, why);
}

/**
 * When the raise was entered that took the wages of `day` above the ESI limit: the one that was known on the day itself, or else
 * the last day of typing on which they went from within it to above it. Null: they were never known to be within it.
 */
export function raiseEnteredOn(person: CoverPerson, company: CoverCompany, day: Date): Date | null {
  let raisedOn: Date | null = null;
  let wasLow: boolean | null = null;
  for (const typed of typedDays(person)) {
    // Typing the same pay again later, for example in two parts on two days, is no new raise.
    if (raisedOn && raisedOn <= day && typed > day && !wasLow) return raisedOn;
    const isLow = isWithin(payDay('ESI', person, company, pricedLines(person.entries, dayAfter(typed)), day));
    if (wasLow && isLow === false) raisedOn = typed;
    // The old pay can be ended before the new one is entered. Until then the last wages that were known count.
    wasLow = isLow ?? wasLow;
  }
  return raisedOn;
}

/** Somebody above the limit stays in until the end of the half-year, or of a later one in which the raise was entered. */
const staysUntil = (month: Date, raisedOn: Date | null): Date => halfYearEnd(later(month, raisedOn));

/**
 * On 1 April and 1 October the law looks again. A raise takes nobody out on that day when it was entered later, or only on
 * that day for days before it.
 */
function isTooLate(person: CoverPerson, company: CoverCompany, start: Date, raisedOn: Date): boolean {
  if (raisedOn.getTime() !== start.getTime()) return raisedOn > start;
  const before = raiseEnteredOn(person, company, dayBefore(start));
  return !!before && before >= start;
}

/**
 * Whether the person was in ESI in this half-year before the month: an answer from everything that can say it, null where
 * nobody can. `raisedOn`: when the raise was entered that took them above the limit.
 */
function inEsiBefore(person: CoverPerson, company: CoverCompany, month: Date, raisedOn: Date | null): (boolean | null)[] {
  const start = halfYearStart(month);
  const isLateRaise = !!raisedOn && isTooLate(person, company, start, raisedOn);
  if (month.getTime() === start.getTime() && !isLateRaise) return [];
  const earlier = esiIn(person.esi.filter((line) => line.month < month), monthsLater(month, -1));
  if (earlier) return [earlier.cover !== 'OUT'];
  const days = daysOf('ESI', person, company, start, dayBefore(month));
  if (!isLateRaise) return days.map(isWithin);
  // With a late raise the last pay of the month before the half-year says it too: as it is now, and as it was known then.
  const lastPay = (typedBefore?: Date) => {
    const monthBefore = daysOf('ESI', person, company, monthsLater(start, -1), dayBefore(start), typedBefore);
    return monthBefore.filter(({ hasPay }) => hasPay).at(-1) ?? monthBefore.at(-1);
  };
  return [lastPay(), lastPay(start), ...days].flatMap((day) => (day ? isWithin(day) : []));
}

/** Null: there is nothing to decide. */
export function esiProposal(person: CoverPerson, company: CoverCompany, month: Date): Proposal<HrEsiCoverKind> | null {
  const days = decidingDays('ESI', person, company, month);
  const last = days.at(-1);
  if (!last) return null;
  const missing = kindMissing(days);
  if (missing) return missing;
  if (last.limit === null) {
    const [first] = inOrder(company.law.filter(({ key }) => key === 'ESI_CEILING').map(({ validFrom }) => validFrom));
    return ask(`The ESI limit of before ${inWords(first)} is not in our table. Say yourself whether this person is in ESI.`);
  }
  const counts = countedForEsi(person, last);
  if (isWithin(last)) return propose('IN', `${counts}.`);

  const raisedOn = raiseEnteredOn(person, company, last.day);
  const until = staysUntil(month, raisedOn);
  const wasIn = [cameIn('ESI', person, company, month), ...inEsiBefore(person, company, month, raisedOn), ...days.slice(0, -1).map(isWithin)];
  if (wasIn.includes(true)) {
    const why = raisedOn && raisedOn > halfYearEnd(month)
      ? `The raise was entered on ${inWords(raisedOn)}. Whoever was in ESI then stays in until ${inWords(until)}.`
      : `${counts}. Whoever was in ESI in this half-year stays in until ${inWords(until)}.`;
    return propose('UNTIL_PERIOD_END', why, until);
  }
  if (wasIn.includes(null)) {
    const [first] = daysOf('ESI', person, company, halfYearStart(month), last.day);
    return askBefore(`${counts}. Whoever was in ESI on ${inWords(first.day)} stays in until ${inWords(until)}. Say whether this person was.`);
  }
  return propose('OUT', `${counts}.`);
}

// ── When HR is asked ──────────────────────────────────────────────────────────────────────────────────────────────────

/** One month ahead at least, so HR hears in time of a 58th birthday and of a raise that is planned. */
export const coverSpan = (from: Date, today: Date): { from: Date; to: Date } => ({ from, to: later(from, monthsLater(today, 1)) });

/** HR has said something else to this very proposal. */
const isDeclined = <K>(line: { cover: K; proposed: K | null }, { cover }: Proposal<K>): boolean => line.cover !== line.proposed && line.proposed === cover;

function openPf(person: CoverPerson, company: CoverCompany, month: Date): Proposal<HrPfCoverKind> | null {
  const proposal = pfProposal(person, company, month);
  const line = pfIn(person.pf, month);
  if (!proposal || !line) return proposal;
  if (proposal.cover) return proposal.cover !== line.cover && !isDeclined(line, proposal) ? proposal : null;
  // A question opens no month that has a cover, but for the one in which pension ends: for whoever is in with pension, and for
  // whoever comes in then, unless HR has said no to PF.
  const canHavePension = line.cover === 'PF_AND_PENSION' || (line.cover === 'OUT' && (!line.proposed || line.proposed === 'OUT'));
  return canHavePension && line.month < month && isIn(month, pensionEnd(person, company, month).day) ? proposal : null;
}

function openEsi(person: CoverPerson, company: CoverCompany, month: Date): Proposal<HrEsiCoverKind> | null {
  const proposal = esiProposal(person, company, month);
  const line = lineOf(person.esi, month);
  if (!proposal || !line) return proposal;
  const holds = esiIn(person.esi, month)!;
  if (!proposal.cover || (proposal.cover === holds.cover && proposal.until?.getTime() === holds.until?.getTime())) return null;
  const isSameHalfYear = halfYearStart(line.month).getTime() === halfYearStart(month).getTime();
  return isSameHalfYear && isDeclined(line, proposal) ? null : proposal;
}

/** The first month from `from` to `to` that needs a decision, for PF and for ESI. The later ones depend on it. */
export function openCovers(person: CoverPerson, company: CoverCompany, from: Date, to: Date): { pf: Open<HrPfCoverKind> | null; esi: Open<HrEsiCoverKind> | null } {
  const first = <K>(openOf: (month: Date) => Proposal<K> | null): Open<K> | null => {
    for (let month = from; month <= to; month = monthsLater(month, 1)) {
      const open = openOf(month);
      if (open) return { month, ...open };
    }
    return null;
  };
  return { pf: first((month) => openPf(person, company, month)), esi: first((month) => openEsi(person, company, month)) };
}

// ── What HR may choose ────────────────────────────────────────────────────────────────────────────────────────────────

/** Without `employeeOn` and `employerOn` what each side pays on stays as it is. */
export type SentPf = { cover: HrPfCoverKind; employeeOn?: HrPfBase; employerOn?: HrPfBase; reason: string | null };
export type SentEsi = { cover: HrEsiCoverKind; reason: string | null };

const notRegistered = (scheme: Scheme) => new ConflictException({ message: `The company is not registered for ${scheme}. Enter it on Pay setup first.`, code: 'NOT_REGISTERED' });
const reasonNeeded = () => refused('reason', 'Write why you decide this.');

/** What is stored for a month. Where the server can only ask, no answer needs a reason. Full pay that is new always does. */
export function checkedPf(person: CoverPerson, company: CoverCompany, month: Date, { cover, reason, ...sent }: SentPf): Omit<PfLine, 'month'> {
  if (!company.pfSince) throw notRegistered('PF');
  const { age, day } = pensionEnd(person, company, month);
  if (cover === 'PF_AND_PENSION' && day && day < month) throw refused('cover', `${age} since ${inWords(day)}: pension has ended. Choose PF without pension.`);
  const now = pfIn(person.pf, month);
  const sideOn = (side: 'employeeOn' | 'employerOn'): HrPfBase => (cover === 'OUT' ? 'CEILING' : (sent[side] ?? now?.[side] ?? 'CEILING'));
  const on = { employeeOn: sideOn('employeeOn'), employerOn: sideOn('employerOn') };
  if (on.employerOn === 'FULL_PAY' && on.employeeOn === 'CEILING') throw refused('employerOn', 'The company pays on full pay only when the employee does.');
  const proposed = pfProposal(person, company, month)?.cover ?? null;
  const isNewFullPay = (['employeeOn', 'employerOn'] as const).some((side) => on[side] === 'FULL_PAY' && now?.[side] !== 'FULL_PAY');
  if (((proposed && cover !== proposed) || isNewFullPay) && !reason) throw reasonNeeded();
  return { cover, ...on, proposed };
}

/** What is stored for a month, with the day until which somebody above the limit stays in. */
export function checkedEsi(person: CoverPerson, company: CoverCompany, month: Date, { cover, reason }: SentEsi): Omit<EsiLine, 'month'> {
  if (!company.esiSince) throw notRegistered('ESI');
  const last = decidingDays('ESI', person, company, month).at(-1);
  const isLow = last ? isWithin(last) : null;
  if (cover === 'IN' && isLow === false) throw refused('cover', `${countedForEsi(person, last!)}. Choose until the end of the half-year, or not in ESI.`);
  if (cover === 'UNTIL_PERIOD_END' && isLow) throw refused('cover', `${countedForEsi(person, last!)}. Choose in ESI, or not in ESI.`);
  const proposed = esiProposal(person, company, month)?.cover ?? null;
  if (proposed && cover !== proposed && !reason) throw reasonNeeded();
  return { cover, until: cover === 'UNTIL_PERIOD_END' ? staysUntil(month, last ? raiseEnteredOn(person, company, last.day) : null) : null, proposed };
}
