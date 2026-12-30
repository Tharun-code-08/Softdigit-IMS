/** What every bank connection does. One class per bank; only the pretend bank exists until a bank gives its documents. */

/** What the bank is asked to pay. The reference is the payment's own, for life. */
export type BankOrder = { reference: string; amount: string; holder: string; account: string; ifsc: string };
/** The account that pays. What a bank issues beyond it comes with that bank's connection. */
export type BankLogin = { account: string; ifsc: string };

export type BankAnswerStatus = 'ACCEPTED' | 'AWAITING_APPROVAL' | 'PAID' | 'RETURNED' | 'REJECTED' | 'DUPLICATE' | 'UNKNOWN';
/**
 * One instruction that the bank holds, with what it says of it now. `entryId`: the bank's own id of that instruction. A code that the
 * connection does not know is UNKNOWN, which counts as still pending.
 */
export type BankAnswer = { entryId: string; status: BankAnswerStatus; bankRef?: string; code?: string; message?: string; /** The day on which the bank paid, like 2027-02-05. */ paidOn?: string };

export interface BankConnector {
  readonly code: string;
  readonly name: string;
  /** Whether the bank refuses a second instruction with the same reference, and for how long it remembers one. */
  readonly refusesDuplicates: boolean;
  readonly resendWithinMs: number;
  readonly maxPerRequest: number;
  test(login: BankLogin): Promise<{ ok: boolean; message: string }>;
  /** A reference without an answer is one of which nobody knows whether the bank has it. So is every reference when this throws. */
  send(login: BankLogin, orders: readonly BankOrder[]): Promise<ReadonlyMap<string, BankAnswer>>;
  /** Every instruction that the bank holds under each reference. None: the bank does not know the reference. */
  status(login: BankLogin, references: readonly string[]): Promise<ReadonlyMap<string, readonly BankAnswer[]>>;
}
