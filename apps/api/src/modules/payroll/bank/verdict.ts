import type { BankAnswer, BankAnswerStatus } from './connector';

export type Verdict = { is: 'PAID' | 'RETURNED' | 'REJECTED' | 'AT_BANK' | 'AWAITING_APPROVAL' | 'NOT_KNOWN'; answer?: BankAnswer };

/**
 * What all that the bank holds under one reference means. Money that went out wins over any rejection, because a second instruction with
 * the same reference is rejected while the first one pays. `old`: the entries that rejected an earlier attempt, which say nothing of
 * this one.
 */
export function verdictOf(answers: readonly BankAnswer[], old: ReadonlySet<string>): Verdict {
  const first = (status: BankAnswerStatus) => answers.find((answer) => answer.status === status && !(status === 'REJECTED' && old.has(answer.entryId)));
  const order = [
    ['RETURNED', 'RETURNED'], ['PAID', 'PAID'], ['AWAITING_APPROVAL', 'AWAITING_APPROVAL'], ['ACCEPTED', 'AT_BANK'], ['UNKNOWN', 'AT_BANK'],
    ['REJECTED', 'REJECTED'], ['DUPLICATE', 'AT_BANK'],
  ] as const;
  for (const [status, is] of order) {
    const answer = first(status);
    if (answer) return { is, answer };
  }
  return { is: 'NOT_KNOWN' };
}
