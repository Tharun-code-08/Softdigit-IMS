import { type HrDueKind, Prisma } from '@prisma/client';
import type { Amount, SalaryAmount } from '../../../common/ledger-port/payroll-port';
import { type ShopDays, splitByDays } from '../books/shop-days';
import { monthInWords } from '../pay-months';
import { totalOf } from './due-amounts';
import type { Due } from './due-kinds';
import { type DueParts, isKnown, type StoredDue } from './due-rules';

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

/** Whether an approved run behind the due made no entry, as this person may know it. */
export const isNotThere = (isOwner: boolean, { due, parts, adminNotBooked }: Pick<StoredDue, 'due' | 'parts' | 'adminNotBooked'>): boolean =>
  piecesOf(due.kind, parts).some(({ payslipId, isBooked }) => !!payslipId && !isBooked) || isKnown(isOwner, adminNotBooked ?? null);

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

/** As it is kept with the payment. */
export type Kept = { line: Amount['line']; shopId: string; amount: string }[];
/** A payment of the same due from before that still counts. `kept`: null when it made no entry. */
export type Earlier = { amount: Money; kept: Kept | null };
const on = (kept: Kept, line: Amount['line']): AtShop[] => kept.filter((one) => one.line === line).map(({ shopId, amount }) => ({ shopId, amount: new Prisma.Decimal(amount) }));

type Asked = {
  kind: HrDueKind;
  /** What the runs owe for the due at each shop, with the admin charge as their entries have it. */
  stands: readonly AtShop[];
  /** `due`: the admin charge on everybody of the month together. `stands`: what the entries of the runs have of it. `shopId`: where that stands. */
  admin: { due: Money; stands: Money; shopId: string };
  earlier: readonly Earlier[];
  amount: Money;
  /** Interest and fee. */
  charges: Money;
  mainShop: string;
};
/**
 * The entry of a payment without the line of the bank. The admin charge of a month is known only when all of its runs are, so what the
 * entries of the runs have too little or too much of it goes in here, once: as a cost, and as owed.
 */
export function entryOf({ kind, stands, admin, earlier, amount, charges, mainShop }: Asked): Amount[] {
  const difference = admin.due.minus(admin.stands).minus(totalOf(earlier.flatMap(({ kept }) => on(kept ?? [], 'EMPLOYER_PF'))));
  const open = earlier.reduce<Open>(
    (rest, one) => addedUp([...[...rest].map(([shopId, own]) => ({ shopId, amount: own })), ...(one.kept ? on(one.kept, kind) : clearedBy(rest, one.amount, mainShop)).map((gone) => ({ ...gone, amount: gone.amount.negated() }))]),
    addedUp(stands),
  );
  const now = addedUp([...[...open].map(([shopId, own]) => ({ shopId, amount: own })), { shopId: admin.shopId, amount: difference }]);
  const owed = addedUp([...clearedBy(now, amount, mainShop), { shopId: admin.shopId, amount: difference.negated() }]);
  return [
    ...[...owed].map(([shopId, own]) => ({ line: kind, partId: null, shopId, amount: own })), { line: 'EMPLOYER_PF' as const, partId: null, shopId: admin.shopId, amount: difference },
    { line: 'DUES_CHARGES' as const, partId: null, shopId: mainShop, amount: charges },
  ].filter((one) => !one.amount.isZero());
}

const TEXTS: Record<HrDueKind, (due: Due) => string> = {
  PF: ({ period }) => `PF for ${monthInWords(period)}`, ESI: ({ period }) => `ESI for ${monthInWords(period)}`, PROFESSIONAL_TAX: ({ period }) => `Professional tax for the half-year from ${monthInWords(period)}`,
  WELFARE_FUND: ({ period }) => `Welfare fund for ${period.getUTCFullYear()}`, INCOME_TAX: ({ period }) => `Income tax on pay paid in ${monthInWords(period)}`,
};
/** How the books call it. */
export const entryText = (due: Due): string => TEXTS[due.kind](due);
