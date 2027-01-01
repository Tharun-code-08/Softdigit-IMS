/**
 * Giving a product a barcode. The server takes no key for it, so after a lost answer, or when the code is taken, the codes of the
 * product are read: once it is among them it is done, whoever sent it. Pure rules, tested in link-once.test.ts.
 */
import { describeError } from '@/lib/errors';
import { classifySaveError } from '@/lib/save-once';

export type LinkEnd =
  | { end: 'linked' }
  /** Such as "Barcode is already assigned to PEN-1 (Blue pen)". */
  | { end: 'refused'; message: string }
  /** No answer came back, and the product could not be read either, or does not have it (yet). */
  | { end: 'unknown'; message: string };

export type LinkDeps = {
  link: (productId: string, code: string) => Promise<unknown>;
  /** Every code of the product, as the server has it. */
  codesOf: (productId: string) => Promise<readonly string[]>;
};

const isTaken = (error: unknown) => describeError(error).status === 409;

export async function linkOnce(productId: string, code: string, { link, codesOf }: LinkDeps): Promise<LinkEnd> {
  try {
    await link(productId, code);
    return { end: 'linked' };
  } catch (error) {
    const { message } = describeError(error);
    const isRefused = classifySaveError(error, false).end === 'refused';
    if (isRefused && !isTaken(error)) return { end: 'refused', message };
    const codes = await codesOf(productId).catch(() => null);
    if (codes?.includes(code)) return { end: 'linked' };
    return { end: isRefused ? 'refused' : 'unknown', message };
  }
}
