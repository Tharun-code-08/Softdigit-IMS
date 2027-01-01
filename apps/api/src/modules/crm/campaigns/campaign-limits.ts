/** An object, so a test can make them small. */
export const CAMPAIGN_LIMITS = {
  /** Customers in one group that is written to. */
  people: 10_000,
  /** The database stops a group that takes longer to work out. */
  timeoutMs: 15_000,
  segments: 100,
  /** Messages of one campaign in one round of the sweep, which comes every minute. */
  perRound: 20,
  /** A send that has not come back after this long stopped half way. */
  hungMs: 10 * 60_000,
  /** How far ahead a start can be chosen: what people agreed to, and the group, should still be about the same. */
  daysAhead: 90,
};
export type CampaignChannel = 'WHATSAPP' | 'EMAIL';
/** How long after a message an answer belongs to it. */
export const ANSWER_DAYS = 14;
