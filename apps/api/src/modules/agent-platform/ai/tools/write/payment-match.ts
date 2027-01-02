import { Prisma } from '@prisma/client';
import { numberRank } from '../../../menu/document-request';

/** What a payment can be held against: a customer's invoice or a supplier's bill. */
export type Payable = {
  id: string;
  /** Its own number, and on a supplier bill also the supplier's. */
  numbers: ReadonlyArray<string | null | undefined>;
  /** What is still owed on it, credits taken off. */
  open: Prisma.Decimal;
  /** Its amounts are in another currency than the company's. */
  foreign: boolean;
};

export type PaymentMatch<B extends Payable> =
  | { bill: B }
  /** `which`: several fit, or none fits for sure. `too-much`: more than any one of them has open. `nothing-open`: nothing is owed. */
  | { ask: 'which' | 'too-much' | 'nothing-open'; bills: B[] };

/** The bills a number means: the same number, else the same figure with other zeros or without its prefix. Never one that only contains it. */
export function billsNumbered<B extends Payable>(bills: readonly B[], number: string): B[] {
  const ranked = bills.map((bill) => ({ bill, rank: Math.min(...bill.numbers.map((one) => (one ? numberRank(one, number) : 3))) }));
  const same = ranked.filter(({ rank }) => rank === 0);
  return (same.length ? same : ranked.filter(({ rank }) => rank === 1)).map(({ bill }) => bill);
}

/**
 * The bill of one customer or supplier that a payment is for, when no number was given: the one with exactly that amount open, else the
 * only one that is open. Anything less sure is asked. An amount is compared only with bills in the company's own currency.
 */
export function matchPayment<B extends Payable>(bills: readonly B[], amount?: Prisma.Decimal): PaymentMatch<B> {
  const open = bills.filter((bill) => bill.open.gt(0));
  if (!open.length) return { ask: 'nothing-open', bills: [] };
  const own = open.filter((bill) => !bill.foreign);
  if (amount) {
    const exact = own.filter((bill) => bill.open.eq(amount));
    if (exact.length === 1) return { bill: exact[0]! };
    if (exact.length > 1) return { ask: 'which', bills: exact };
    if (own.length === open.length && own.every((bill) => bill.open.lt(amount))) return { ask: 'too-much', bills: own };
  }
  const [only] = open;
  if (open.length === 1 && !(only!.foreign && amount)) return { bill: only! };
  // Those the amount fits on come first.
  const fits = (bill: B) => Number(Boolean(amount && !bill.foreign && bill.open.lt(amount)));
  return { ask: 'which', bills: [...open].sort((one, other) => fits(one) - fits(other)) };
}

/** A card's number, run together or in its groups. */
const LONG_NUMBER = /(?<![\p{L}\p{N}])(?:\d{13,19}|\d{4}([ -])\d{4}\1\d{4}\1\d{1,4}(?:\1\d{1,3})?|\d{4}[ -]\d{6}[ -]\d{4,5})(?![\p{L}\p{N}])/gu;

/** The text without numbers of 13 to 19 digits: one can be a card's, and goes into no payment and no text for the model. */
export const withoutLongNumbers = (text: string): string => text.replace(LONG_NUMBER, '');

/** A reference as it is compared: "UTR: 4312 5678 9012" and "431256789012" are one. Null for words that name no single payment ("cash"). */
export function referenceKey(reference: string | null | undefined): string | null {
  const key = (reference ?? '').toUpperCase().replace(/[^\p{L}\p{N}]/gu, '').replace(/^(?:UTR|RRN|UPI|REF|TXN|TRANSACTION|CHEQUE|CHQ|CHECK|NUMBER|NO|ID)+(?=\d)/u, '');
  return key.length >= 4 && /\d/.test(key) ? key : null;
}
