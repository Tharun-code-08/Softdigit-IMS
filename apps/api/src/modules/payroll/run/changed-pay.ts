/** When the pay of somebody was changed, beside the review of their last payslip and that of the run. No database here. */

type Entry = { createdAt: Date; endedAt: Date | null; voidedAt: Date | null };
/** `last`: the review that last had a payslip of the person. Null: there is none. `own`: the review of the run itself. Null for a draft. */
type Reviews = { last: Date | null; own: Date | null };

/** `since`: after the last review, and in the numbers of the run. `afterReview`: after its own review, so it is in none of them. */
export function whenChanged(entries: readonly Entry[], { last, own }: Reviews): { since: boolean; afterReview: boolean } {
  const typed = entries.flatMap(({ createdAt, endedAt, voidedAt }) => [createdAt, endedAt, voidedAt]).filter((at) => at !== null);
  const isAfterOwn = (at: Date) => own !== null && at > own;
  return { since: last !== null && typed.some((at) => at > last && !isAfterOwn(at)), afterReview: typed.some(isAfterOwn) };
}
