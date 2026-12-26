import { type HrDueKind, Prisma } from '@prisma/client';
import type { Amount, SalaryAmount } from '../../../common/ledger-port/payroll-port';
import { listed } from '../books/books-text';
import { type ShopDays, splitByDays } from '../books/shop-days';
import { monthInWords } from '../pay-months';
import { totalOf } from './due-amounts';
import type { Due } from './due-kinds';
import { type Charge, type DueFacts, type DueParts, linesOf, type LoadedDues } from './due-rules';

/** What the payment of a due clears in the books, and at which shop. No database here. */

type Money = Prisma.Decimal;
const ZERO = new Prisma.Decimal(0);
export type AtShop = { shopId: string; amount: Money };
/** What is owed at each shop. */
export type Open = ReadonlyMap<string, Money>;

/** What one payslip brings to a due. `payslipId`: none when no pay took it, so it is on nobody's payslip. */
export type DuePiece = { payslipId?: string; isBooked: boolean; amount: Money };
type FromSlip = { payslipId?: string; isBooked?: boolean };
/** Of a kind the one list of the parts that can have something, with everything that is paid for it. Without the admin charge, which is of nobody. */
export function piecesOf(kind: HrDueKind, { pf, esi, pt, fund, income }: DueParts): DuePiece[] {
  const piece = ({ payslipId, isBooked = false }: FromSlip, amounts: Money[]): DuePiece => ({ payslipId, isBooked, amount: totalOf(amounts.map((amount) => ({ amount }))) });
  const pieces = {
    PF: () => pf.map((part) => piece(part, [part.pf.employeeShare, part.pf.pensionPart, part.pf.employerShare, part.insurance])),
    ESI: () => esi.map((part) => piece(part, [part.employee, part.employer])),
    PROFESSIONAL_TAX: () => pt.map((part) => piece(part, [part.tax])),
    WELFARE_FUND: () => fund.map((part) => piece(part, [part.employee, part.employer])),
    INCOME_TAX: () => income.map((part) => piece(part, [part.tax])),
  }[kind]();
  return pieces.filter(({ amount }) => !amount.isZero());
}

/**
 * What of a payslip stands at each shop for one due. `credited`: what its entry owes there on the line of the due. `all`: the amounts of this payslip for
 * every due of the kind, the oldest first. Each is split by the days, and the newest takes what is left, so that all of them together
 * are what the entry has.
 */
export function standsAt(credited: readonly AtShop[], shopDays: ShopDays, all: readonly { id: string; amount: Money }[], id: string): AtShop[] {
  const own = all.find((one) => one.id === id);
  if (!own) return [];
  const isWhole = totalOf(all).eq(totalOf(credited));
  if (!isWhole || all.at(-1) !== own) return splitByDays(own.amount, shopDays);
  const others = all.slice(0, -1).flatMap(({ amount }) => splitByDays(amount, shopDays).map((one) => ({ ...one, amount: one.amount.negated() })));
  return [...addedUp([...credited, ...others])].map(([shopId, amount]) => ({ shopId, amount }));
}

export function addedUp(amounts: readonly AtShop[]): Map<string, Money> {
  const sums = new Map<string, Money>();
  for (const { shopId, amount } of amounts) sums.set(shopId, (sums.get(shopId) ?? ZERO).plus(amount));
  return sums;
}

/** What a payslip owes on the line of a due, at each shop. */
export const creditedOn = (line: HrDueKind, amounts: readonly SalaryAmount[]): AtShop[] =>
  amounts.filter((one) => one.line === line && (one.of === 'DEDUCTION' || one.of === 'COMPANY')).map(({ shopId, amount }) => ({ shopId, amount }));

/** A payment of everything clears each shop to the paisa, and what is above it stays at `mainShop`. One of a part is split by what is open. */
export function clearedBy(open: Open, amount: Money, mainShop: string): AtShop[] {
  const shops = [...open].map(([shopId, own]) => ({ shopId, amount: own })).filter((one) => !one.amount.isZero());
  const all = totalOf(shops);
  const cleared = amount.gte(all)
    ? [...addedUp([...shops, { shopId: mainShop, amount: amount.minus(all) }])].map(([shopId, own]) => ({ shopId, amount: own }))
    : splitByDays(amount, shops.filter((one) => one.amount.gt(0)).map((one) => ({ shopId: one.shopId, days: one.amount.times(100).toNumber() })));
  return cleared.filter((one) => !one.amount.isZero());
}

/** As it is kept with the payment. `later`: from an entry of its own, which put the admin charge right after a run was approved again. */
export type Kept = { line: Amount['line']; shopId: string; amount: string; later?: true }[];
/** A payment of the same due from before that still counts, the oldest first. `kept`: null when it made no entry. */
export type Earlier = { amount: Money; kept: Kept | null };
const on = (kept: Kept, line: Amount['line']): AtShop[] => kept.filter((one) => one.line === line).map(({ shopId, amount }) => ({ shopId, amount: new Prisma.Decimal(amount) }));

/**
 * The admin charge of a month is known only when all of its runs are. `difference`: what the entries have too little or too much of it,
 * without what earlier payments put right. Where a run without an entry carries some, somebody has said that the unpaid amount stands in
 * the books, and that is the right one: then nothing is missing. `due`: on everybody of the month together.
 */
export function chargeOf(charges: readonly Charge[], due: Money, earlier: readonly Earlier[], mainShop: string): { shopId: string; booked: AtShop[]; notBooked: AtShop[]; difference: Money } {
  const at = (charge?: Charge) => charge?.shopId ?? mainShop;
  const isThere = ({ amount }: Charge) => !amount.isZero();
  const booked = charges.filter((charge) => charge.isBooked && isThere(charge)).map((charge) => ({ shopId: at(charge), amount: charge.amount }));
  const open = due.minus(totalOf(booked)).minus(totalOf(earlier.flatMap(({ kept }) => on(kept ?? [], 'EMPLOYER_PF'))));
  const byHand = charges.find((charge) => !charge.isBooked && isThere(charge));
  const isByHand = !!byHand && open.gt(0);
  return { shopId: at(charges.find(isThere)), booked, notBooked: isByHand ? [{ shopId: at(byHand), amount: open }] : [], difference: isByHand ? ZERO : open };
}

/** `noPay`: tax that no pay took. No run owes it in the books. */
export type Totals = { booked: Money; notBooked: Money; noPay: Money };
/** What is still open of each, and for each payment how much of it went to tax that no pay took. An entry clears first what a run owes in the books, a payment without one first what does not stand there. */
export function courseOf(totals: Totals, payments: readonly Earlier[], kind: HrDueKind): Totals & { stays: Money[] } {
  const rest = { ...totals };
  const stays = payments.map(({ amount, kept }) => {
    let left = kept ? totalOf(on(kept, kind)) : amount;
    let toNoPay = ZERO;
    for (const pool of kept ? (['booked', 'notBooked', 'noPay'] as const) : (['notBooked', 'noPay', 'booked'] as const)) {
      const part = Prisma.Decimal.max(0, Prisma.Decimal.min(left, rest[pool]));
      rest[pool] = rest[pool].minus(part);
      left = left.minus(part);
      if (pool === 'noPay' && kept) toNoPay = part;
    }
    return toNoPay;
  });
  return { ...rest, stays };
}
/** The three amounts of a due, as this person sees it. */
export function totalsOf(facts: DueFacts, loaded: LoadedDues, earlier: readonly Earlier[]): Totals {
  if (facts.waits) return { booked: ZERO, notBooked: ZERO, noPay: ZERO };
  const pieces = piecesOf(facts.due.kind, facts.parts);
  const charge = chargeOf(facts.charges ?? [], adminDue(facts, loaded), earlier, '');
  const those = (is: (piece: DuePiece) => boolean) => pieces.filter(is);
  return {
    booked: totalOf([...those(({ isBooked }) => isBooked), ...charge.booked]), notBooked: totalOf([...those(({ payslipId, isBooked }) => !!payslipId && !isBooked), ...charge.notBooked]),
    noPay: totalOf(those(({ payslipId }) => !payslipId)),
  };
}
/** What is due beside what the payslips bring: the admin charge for PF, and for the others nothing. */
export const adminDue = (facts: DueFacts, loaded: LoadedDues): Money => totalOf(linesOf(facts, loaded)).minus(totalOf(piecesOf(facts.due.kind, facts.parts)));

/** `amount` of what is at these shops, and how much of it did not find anything there. */
function spread(at: Open, amount: Money): { rest: Open; left: Money } {
  const all = totalOf([...at.values()].map((own) => ({ amount: own })));
  const part = Prisma.Decimal.max(0, Prisma.Decimal.min(all, amount));
  if (part.isZero()) return { rest: at, left: amount };
  return { rest: without(at, clearedBy(at, part, '')), left: amount.minus(part) };
}
const listOf = (at: Open): AtShop[] => [...at].map(([shopId, amount]) => ({ shopId, amount }));
const without = (at: Open, gone: readonly AtShop[]): Open => addedUp([...listOf(at), ...gone.map((one) => ({ ...one, amount: one.amount.negated() }))]);

/** What the payslips of the runs owe for the due at each shop, without the admin charge. */
export type Stands = { booked: AtShop[]; notBooked: AtShop[] };
type Asked = {
  kind: HrDueKind;
  stands: Stands;
  noPay: Money;
  charges: readonly Charge[];
  /** The admin charge on everybody of the month together. */
  admin: Money;
  earlier: readonly Earlier[];
  amount: Money;
  /** Interest and fee. */
  interest: Money;
  mainShop: string;
};
/**
 * The entry of a payment without the line of the bank. What the entries of the runs have too little or too much of the admin charge goes
 * in here, once: as a cost, and as owed. A payment that made no entry has cleared what does not stand in the books before anything else.
 */
export function entryOf({ kind, stands, noPay, charges, admin, earlier, amount, interest, mainShop }: Asked): Amount[] {
  const charge = chargeOf(charges, admin, earlier, mainShop);
  let [booked, notBooked, noPayLeft]: [Open, Open, Money] = [addedUp([...stands.booked, ...charge.booked]), addedUp([...stands.notBooked, ...charge.notBooked]), noPay];
  for (const one of earlier) {
    if (one.kept) continue;
    const first = spread(notBooked, one.amount);
    const toNoPay = Prisma.Decimal.min(first.left, noPayLeft);
    noPayLeft = noPayLeft.minus(toNoPay);
    const last = spread(booked, first.left.minus(toNoPay));
    [booked, notBooked] = [without(last.rest, [{ shopId: mainShop, amount: last.left }]), first.rest];
  }
  const cleared = earlier.flatMap(({ kept }) => on(kept ?? [], kind));
  const open = addedUp([...listOf(without(addedUp([...listOf(booked), ...listOf(notBooked)]), cleared)), { shopId: charge.shopId, amount: charge.difference }]);
  const owed = addedUp([...clearedBy(open, amount, mainShop), { shopId: charge.shopId, amount: charge.difference.negated() }]);
  return [
    ...listOf(owed).map((one) => ({ line: kind, partId: null, ...one })), { line: 'EMPLOYER_PF' as const, partId: null, shopId: charge.shopId, amount: charge.difference },
    { line: 'DUES_CHARGES' as const, partId: null, shopId: mainShop, amount: interest },
  ].filter((one) => !one.amount.isZero());
}

const TEXTS: Record<HrDueKind, (due: Due) => string> = {
  PF: ({ period }) => `PF for ${monthInWords(period)}`, ESI: ({ period }) => `ESI for ${monthInWords(period)}`, PROFESSIONAL_TAX: ({ period }) => `Professional tax for the half-year from ${monthInWords(period)}`,
  WELFARE_FUND: ({ period }) => `Welfare fund for ${period.getUTCFullYear()}`, INCOME_TAX: ({ period }) => `Income tax on pay paid in ${monthInWords(period)}`,
};
/** How the books call it. */
export const entryText = (due: Due): string => TEXTS[due.kind](due);

/** Whose pay can be read from a payment of a due although no name stands there. Null: nobody's. */
export function aloneText(people: readonly { employeeId: string; name: string; shops: readonly string[] }[]): string | null {
  const names = new Map(people.map(({ employeeId, name }) => [employeeId, name]));
  if (names.size === 1) return 'It is for one person, so their pay can be worked out from it.';
  const inShop = new Map<string, Set<string>>();
  for (const { employeeId, shops } of people) for (const shopId of shops) inShop.set(shopId, (inShop.get(shopId) ?? new Set()).add(employeeId));
  const alone = [...new Set([...inShop.values()].filter(({ size }) => size === 1).flatMap((ids) => [...ids]))].map((id) => names.get(id)!).sort((a, b) => a.localeCompare(b));
  if (!alone.length) return null;
  return `${listed(alone)} ${alone.length === 1 ? 'is the only one' : 'are each the only one'} of it in a shop, so that pay can be worked out from it.`;
}
