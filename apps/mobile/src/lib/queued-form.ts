/** What the forms of receipts and issues have in common: both go out through the queue of the phone. Pure rules, tested in queued-form.test.ts. */
import type { FieldAnswer } from '@/lib/assistant-fields';
import type { OwnAnswers } from '@/lib/company-fields';

/** A line that has no name yet: a queued document of an earlier build has only the ids of its products. */
export const UNNAMED = 'Product';

/** What a product says about a line that came without it, such as one that an order has filled in. */
export type ProductFacts = { productCode: string; description: string; uom: string; isSerialised?: boolean; expiryTracking?: 'NONE' | 'OPTIONAL' | 'MANDATORY' };
export type Facts = ReadonlyMap<string, ProductFacts>;

export const lineName = ({ productCode, description }: Pick<ProductFacts, 'productCode' | 'description'>): string => `${productCode} — ${description}`;

const isAnswer = (value: unknown): value is FieldAnswer => typeof value === 'string' || typeof value === 'boolean' || (Array.isArray(value) && value.every((one) => typeof one === 'string'));

/** The answers to the company's own fields out of a request that was queued without its form. */
export function answersSent(customFields: unknown): OwnAnswers {
  if (typeof customFields !== 'object' || customFields === null || Array.isArray(customFields)) return {};
  return Object.fromEntries(Object.entries(customFields).flatMap(([key, value]): [string, FieldAnswer | null][] => {
    if (typeof value === 'number') return [[key, String(value)]];
    return value === null || isAnswer(value) ? [[key, value]] : [];
  }));
}

/** A kept form knows these answers, or an earlier build had none. */
export const keptAnswers = (own: unknown): OwnAnswers => (typeof own === 'object' && own !== null && !Array.isArray(own) ? (own as OwnAnswers) : {});

/** Puts a line back where it was, as far as there still is that place. Nothing changes when it is there again already. */
export function backAt<T>(lines: readonly T[], line: T, at: number, idOf: (line: T) => string): T[] {
  if (lines.some((one) => idOf(one) === idOf(line))) return [...lines];
  return [...lines.slice(0, at), line, ...lines.slice(at)];
}

export type SaveMode = 'draft' | 'post';
type SavedDocument = { posted: boolean; postError: string | null };
/**
 * What is said once the server has the document. `problem`: posting was asked for and did not happen, so it has to be read, and not
 * just flash by. Posted although only a draft was asked for: "Save & Post" was on its way already.
 */
export function savedWords({ posted, postError }: SavedDocument, mode: SaveMode, words: { name: string; posted: (name: string) => string; explain?: (reason: string) => string }): { said: string; problem: string | null } {
  const { name, explain = (reason: string) => reason } = words;
  if (posted) return { said: words.posted(name), problem: null };
  if (mode === 'post') return { said: `${name} saved as a draft`, problem: `${name} was not posted: ${postError === null ? 'open it and post it.' : explain(postError)}` };
  return { said: postError ? `${name} saved. ${postError}` : `${name} saved as a draft`, problem: null };
}

/** A receipt of a product whose expiry dates are required stays a draft without one, and the phone cannot change a saved draft. */
export const explainExpiry = (reason: string): string => (/expiry date is required/i.test(reason) ? `${reason.replace(/\.$/, '')}. Add the date to this draft on the website, then post it.` : reason);
