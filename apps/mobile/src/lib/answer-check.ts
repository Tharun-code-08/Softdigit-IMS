/**
 * Tells the crash service when the server sends another answer than the one this app was built for: a field that has gone, or that holds another
 * kind of thing. Every hook has a stand-in for a field that is missing, so a renamed amount would be shown as 0 and nobody would know.
 *
 * It only tells. The answer is never held back or changed. A report names the contract, the field and the two kinds, and never what stood there. Tested in
 * answer-check.test.ts.
 */
import { differences, mismatchText } from '@/contracts/check';
import type { Answer, Contract } from '@/contracts/shape';
import { unwrapData } from '@/lib/envelope';
import { reportError } from '@/lib/error-reporting';

/** In one run of the app. An answer is read again and again, and one change of the server can touch many fields. */
const MOST_REPORTS = 10;

/** A company can take these out of its documents, in its settings. Then they are missing by its own wish. */
export const CAN_BE_HIDDEN: ReadonlySet<string> = new Set([
  'brand', 'contractId', 'drawingReference', 'dueDate', 'expectedDate', 'hsnCode', 'lineCategory', 'lineDescription', 'materialGroup', 'remarks', 'rfqId',
]);

/** lib/crash-scrub lets its words through by this name, when they look like `mismatchText`. */
export class AnswerMismatch extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'AnswerMismatch';
  }
}

const told = new Set<string>();

/** Looks at an answer before it is read. Of a list only the first row, as the others are made the same way. */
export function checked(contract: Contract, body: unknown): void {
  try {
    if (told.size >= MOST_REPORTS) return;
    for (const difference of differences(contract, body, { onlyFirst: true })) {
      const isHidden = difference.got === 'missing' && CAN_BE_HIDDEN.has(difference.field.split('.').pop() ?? '');
      const text = mismatchText(contract.name, difference);
      if (isHidden || told.has(text) || told.size >= MOST_REPORTS) continue;
      told.add(text);
      reportError(new AnswerMismatch(text));
    }
  } catch {
    // What cannot be looked at is read as before.
  }
}

/** What stands in an answer that is no list, looked at first. */
export function answerOf<C extends Contract>(contract: C, body: unknown): Answer<C> {
  checked(contract, body);
  return unwrapData<Answer<C>>(body);
}

/** For the tests. */
export const forgetTold = (): void => told.clear();
