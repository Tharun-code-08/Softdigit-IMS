/** What a shop can have done after a sale, and which permission a message of it needs. */
export const CARE_KINDS = {
  WARRANTY: { purpose: 'SERVICE', before: true },
  RENEWAL: { purpose: 'SERVICE', before: true },
  SERVICE: { purpose: 'SERVICE', before: false },
  /** "Time to buy again" is an offer. */
  REPEAT: { purpose: 'PROMOTION', before: false },
  FEEDBACK: { purpose: 'SERVICE', before: false },
} as const;
export type CareKind = keyof typeof CARE_KINDS;
export const KINDS = Object.keys(CARE_KINDS) as CareKind[];

/** An object, so a test can make them small. */
export const CARE_LIMITS = {
  rules: 50,
  /** Customers one rule finds in one round. */
  found: 500,
  /** Messages of a company in one round of the sweep, which comes every five minutes. */
  perRound: 50,
  hungMs: 10 * 60_000,
};
/** A sale older than this when its day comes round, such as after a pause, is left alone. */
export const LATE_DAYS = 7;
/** How long the link of a feedback question works. */
export const LINK_DAYS = 30;
/** An answer this low becomes a complaint by itself. */
export const BAD_RATING = 2;
