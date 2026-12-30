import type { BankAnswer, BankConnector, BankLogin, BankOrder } from './connector';

/**
 * A bank that is none: for tests and local runs, never on a production server (banks.ts). It takes every instruction and says "paid" at
 * the first question, but for a name that begins with "Reject". A test changes what it holds, or makes the next call fail.
 */
export class PretendBank implements BankConnector {
  readonly code = 'PRETEND';
  readonly name = 'Pretend bank';
  refusesDuplicates = true;
  resendWithinMs = 30 * 86_400_000;
  readonly maxPerRequest = 500;

  /** What it holds, by reference. */
  readonly held = new Map<string, BankAnswer[]>();
  /** Every reference that was sent to it, in order. */
  readonly sent: string[] = [];
  /** `before`: the instruction never arrives. `after`: it arrives and the answer is lost. */
  failNext: 'before' | 'after' | null = null;
  /** What it says at the first question about an instruction that nobody changed. */
  settlesAs: BankAnswer['status'] = 'PAID';
  private entries = 0;
  private readonly untouched = new Set<BankAnswer>();

  async test(login: BankLogin) {
    return { ok: true, message: `The pretend bank knows the account ending ${login.account.slice(-4)}.` };
  }

  async send(_: BankLogin, orders: readonly BankOrder[]) {
    const fail = this.failNext;
    this.failNext = null;
    if (fail === 'before') throw new Error('The bank did not answer');
    const answers = new Map<string, BankAnswer>();
    for (const { reference, holder } of orders) {
      this.sent.push(reference);
      // A second instruction with the reference of one that can still pay is refused, as the banks say that they refuse it.
      const isAgain = this.refusesDuplicates && (this.held.get(reference) ?? []).some(({ status }) => status !== 'REJECTED' && status !== 'DUPLICATE');
      const entryId = `E${++this.entries}`;
      const answer: BankAnswer = isAgain ? { entryId, status: 'DUPLICATE', code: 'DUP', message: 'Duplicate payment' }
        : holder.startsWith('Reject') ? { entryId, status: 'REJECTED', code: 'P01', message: 'The account is closed.' }
        : { entryId, status: 'ACCEPTED' };
      if (answer.status === 'ACCEPTED') this.untouched.add(answer);
      this.held.set(reference, [...(this.held.get(reference) ?? []), answer]);
      answers.set(reference, answer);
    }
    if (fail === 'after') throw new Error('The bank did not answer');
    return answers;
  }

  async status(_: BankLogin, references: readonly string[]) {
    return new Map(references.map((reference) => {
      for (const answer of this.held.get(reference) ?? []) {
        if (!this.untouched.delete(answer)) continue;
        answer.status = this.settlesAs;
        answer.bankRef = `UTR${answer.entryId}`;
      }
      return [reference, (this.held.get(reference) ?? []).map((answer) => ({ ...answer }))] as const;
    }));
  }

  /** How many instructions it has paid under a reference. More than one is a person paid twice. */
  paidCount(reference: string): number {
    return (this.held.get(reference) ?? []).filter(({ status }) => status === 'PAID').length;
  }

  /** What the bank says of its newest instruction under a reference, from now on. */
  say(reference: string, change: Partial<BankAnswer>) {
    const answer = this.held.get(reference)!.at(-1)!;
    this.untouched.delete(answer);
    Object.assign(answer, change);
  }
}
