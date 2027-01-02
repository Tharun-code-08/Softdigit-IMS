/**
 * What the app reads of the server's answers, written down once, a file for each kind of record. The hooks take their types from here, the
 * app reports an answer that is another one (lib/answer-check), and the server's own tests hold its routes to it
 * (apps/api/test/phone-answers.e2e-spec.ts). Those tests load this folder by its path, where `@/` is the code of the server: so nothing in here
 * imports anything but this folder and zod.
 *
 * A contract names only what the app reads. What the server always sends is never `optional` here, or nobody would hear of its new name: a field that
 * can be empty is `nullable`. Names that are data, such as a way to pay, are read with `amounts`, so that no report can carry one.
 */
import * as z from 'zod/mini';

// Before the first shape is made: the engine of the phone cannot make code out of text, so zod is not to try.
z.config({ jitless: true });

export { z };
export type Shape = z.core.$ZodType;

export const isObject = (value: unknown): value is Record<string, unknown> => typeof value === 'object' && value !== null && !Array.isArray(value);
const isFigure = (value: unknown): boolean => (typeof value === 'number' ? Number.isFinite(value) : typeof value === 'string' && value.trim() !== '' && Number.isFinite(Number(value)));
const isMoment = (value: unknown): boolean => typeof value === 'string' && !Number.isNaN(Date.parse(value));

export const text = z.string();
/** Money, a quantity or a percentage: a number, or text with a number in it ("12.50"). */
export const amount = z.custom<number | string>(isFigure, { params: { expected: 'amount' } });
/** A day or a point in time. */
export const moment = z.custom<string>(isMoment, { params: { expected: 'date' } });
/** Amounts by names that are not the app's own. */
export const amounts = z.custom<Record<string, number | string>>((value) => isObject(value) && Object.values(value).every(isFigure), { params: { expected: 'amounts' } });
/** The fields that a company has made itself, by its own names. */
export const ownFields = z.nullable(z.custom<Record<string, unknown>>(isObject, { params: { expected: 'object' } }));

/** How a list is read on: from its last row, by the number of the page, by the word that there is more, by how many there are of how many a page, or not at all, as it comes whole. */
export type Pages = 'cursor' | 'numbers' | 'more' | 'counted' | 'whole';

export type Contract<S extends Shape = Shape> = {
  /** Letters and dots. It stands in reports. */
  name: string;
  method: 'GET' | 'POST';
  path: string;
  /** The answer, or one row of it when it is a list. */
  answer: S;
  /** Only of a list. */
  pages?: Pages;
};

/** What a hook finds in an answer. An older server leaves out what it does not know yet, so each field can be missing. */
export type Answer<C extends Contract> = Partial<z.infer<C['answer']>>;

export const one = <S extends Shape>(name: string, method: 'GET' | 'POST', path: string, answer: S): Contract<S> => ({ name, method, path, answer });
export const list = <S extends Shape>(name: string, path: string, answer: S, pages: Pages = 'cursor'): Contract<S> => ({ name, method: 'GET', path, answer, pages });

/** What a list says of the goods in a line, and of whoever a document is for. */
export const goods = z.object({ id: text, productCode: text, description: text });
export const buyer = z.object({ id: text, customerCode: text, customerName: text });

/** One line of a document that the server has worked out and not saved, as the card of the totals shows it (components/ServerTotals). */
export const previewLine = z.object({ lineNo: z.number(), description: z.nullable(text), quantity: amount, uom: text, unitPrice: amount, discountAmount: amount, gstRate: amount, lineValue: amount });
export const previewTotals = z.object({ totalValue: amount, taxableValue: amount, totalCgst: amount, totalSgst: amount, totalIgst: amount, totalCess: amount });
