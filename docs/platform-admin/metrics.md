# Platform Control Center: metric definitions

Every figure on the admin overview uses one of these definitions, so two screens never disagree. Each card shows its time range and when it was last computed. Times are stored in UTC and shown in the admin's time zone; "month" means the calendar month in UTC unless a card says otherwise (assumption: no platform billing time zone is defined in code today; revisit with release 4).

| Metric | Definition | Source |
|---|---|---|
| **Active tenant** | A company that is not deleted, is not suspended (`Company.isActive = true` and `subscriptionStatus` is not `SUSPENDED` or `CANCELLED`), and has at least one successful user sign-in in the last 30 days. Companies with no sign-in in 30 days count as **dormant**, not active. | `companies`, sign-in audit rows |
| **Paying tenant** | An active tenant whose subscription is `ACTIVE` on a paid plan (not a trial, not a free plan). | `companies`, subscription plan |
| **MRR** (monthly recurring revenue) | As computed today by `mrrForCompany` in `platform-subscriptions.service.ts`: over paying tenants, the plan's monthly list price (`PLAN_PRICING.*.monthly.display`), or for yearly billing the yearly plan's per-month price (`yearly.displayPerMonth`); trials count 0. List prices, not invoiced amounts: excludes taxes, one-off charges and discounts. Shown in INR. Taken from `GET /platform/subscriptions/dashboard` so the old web page and the admin agree. | subscription service |
| **Trial conversion** | Of the trials that **ended** in the period, the share that became a paying subscription within 7 days of the trial end. Trials still running are excluded from both sides. | subscription history |
| **AI cost** | Sum of `AiUsageLog` cost (micro-dollars, shown in USD) in the period, split by `purpose`: `ASSISTANT` (the in-app assistant and WhatsApp, which share the user allowance) and `SUPPORT` (the support bot, paid by the platform under `SUPPORT_AI_MONTHLY_CAP_CENTS`). Rows before release 2 are `ASSISTANT`. Provider list prices recorded at call time; not the provider invoice. | `ai_usage_log` |
| **Failed-job rate** | Target: for each queue, failed jobs divided by finished jobs (completed + failed) in the last 24 hours; a job retried and then completed counts as completed. **Not measured yet (release 3):** BullMQ's counts are the jobs it still holds under each queue's retention settings, not a 24-hour window, so a rate from them would be wrong. The overview shows the held counts (waiting, active, failed) and says so. A true 24-hour rate needs per-queue completed and failed counters; that belongs to system operations (release 7). | BullMQ queue stats |
| **First response time** (support) | Time from the hand-over to a person (the move to `WAITING_HUMAN`, `waiting_since`) to the first reply by a person (`first_human_response_at`), for conversations that reached a person. Time the bot was answering does not count, and bot replies are not responses. `PENDING_CUSTOMER` cannot occur before the first reply, so no pause applies. Reported as median and 90th percentile. The customer panel shows the 30-day median as its expectation once there are at least 5 samples, and no promise below that. The deadline for the overdue alert is `SUPPORT_FIRST_RESPONSE_MINUTES` (default 240) after the hand-over. | `support_conversations` |
| **Resolution time** (support) | Time from the first customer message to the move to `RESOLVED`, for conversations resolved in the period, excluding time in `PENDING_CUSTOMER`. Median and 90th percentile; a reopened conversation counts once, to its final resolution. | `support_conversations` |
| **Bot-resolved share** (support) | Conversations resolved without ever reaching `WAITING_HUMAN`, divided by all resolved conversations in the period. | `support_conversations` |

## Rules

- A card with too little data (fewer than 5 items in the period for medians and shares) shows "Not enough data" instead of a number.
- A card whose source fails shows an error on that card only.
- Changing a definition means changing this file in the same commit.
