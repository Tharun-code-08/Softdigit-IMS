/** What a shop can have done after a sale. */
export const KINDS = ['WARRANTY', 'RENEWAL', 'SERVICE', 'REPEAT', 'FEEDBACK', 'BIRTHDAY', 'SOLVED'] as const;
export type CareKind = (typeof KINDS)[number];

/** Kinds that only ask something, on the page behind a link: how a sale was, or whether a ticket was solved (#1175). */
export const asks = (kind: string): boolean => kind === 'FEEDBACK' || kind === 'SOLVED';

/** Which permission a message needs. "Time to buy again" is an offer, a greeting was not asked for either, and so is anything Meta does not call a service. */
export const purposeOf = (kind: string, category: string): 'PROMOTION' | 'SERVICE' => (kind === 'REPEAT' || kind === 'BIRTHDAY' || category !== 'UTILITY' ? 'PROMOTION' : 'SERVICE');
/** What becomes of one that was not sent. Nobody is phoned only to be asked for an opinion, nor after a stop. */
export const unsent = (kind: string, stopped = false): 'SKIPPED' | 'TASK' => (stopped || asks(kind) ? 'SKIPPED' : 'TASK');

/** An object, so a test can make them small. */
export const CARE_LIMITS = {
  rules: 50,
  /** Customers one rule finds in one round. */
  found: 500,
  /** Messages of a company in one round of the sweep, which comes every five minutes. */
  perRound: 50,
  hungMs: 10 * 60_000,
};
/** A sale older than this when its day comes round, such as after a pause, is left alone; and nothing waits longer to be sent. */
export const LATE_DAYS = 7;
/** Nobody is asked again how it was within so many days, however often they buy. */
export const ASK_AGAIN_DAYS = 30;
/** How long the link of a feedback question works. */
export const LINK_DAYS = 30;
/** An answer this low becomes a complaint by itself. */
export const BAD_RATING = 2;
