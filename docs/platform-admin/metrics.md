# Platform Control Center: metric definitions

Every figure on the admin overview uses one of these definitions, so two screens never disagree. Each card shows its time range and when it was last computed. Times are stored in UTC and shown in the admin's time zone; "month" means the calendar month in UTC unless a card says otherwise (assumption: no platform billing time zone is defined in code today; revisit with release 4).

| Metric | Definition | Source |
|---|---|---|
| **Active tenant** | A company that is not deleted, is not suspended (`Company.isActive = true` and `subscriptionStatus` is not `SUSPENDED` or `CANCELLED`), and has at least one successful user sign-in in the last 30 days. Companies with no sign-in in 30 days count as **dormant**, not active. | `companies`, sign-in audit rows |
| **Paying tenant** | An active tenant whose subscription is `ACTIVE` on a paid plan (not a trial, not a free plan). | `companies`, subscription plan |
| **MRR** (monthly recurring revenue) | As computed today by `mrrForCompany` in `platform-subscriptions.service.ts`: over paying tenants, the plan's monthly list price (`PLAN_PRICING.*.monthly.display`), or for yearly billing the yearly plan's per-month price (`yearly.displayPerMonth`); trials count 0. List prices, not invoiced amounts: excludes taxes, one-off charges and discounts. Shown in INR. Taken from `GET /platform/subscriptions/dashboard` so the old web page and the admin agree. | subscription service |
| **Trial conversion** | Of the trials that **ended** in the period, the share that became a paying subscription within 7 days of the trial end. Trials still running are excluded from both sides. | subscription history |
| **AI cost** | Sum of `AiUsageLog` cost (micro-dollars, shown in USD) in the period, split by purpose (assistant, WhatsApp, support) once release 2 adds the purpose column. Provider list prices recorded at call time; not the provider invoice. | `ai_usage_log` |
| **Failed-job rate** | For each queue, failed jobs divided by finished jobs (completed + failed) in the last 24 hours. A job retried and then completed counts as completed. | BullMQ queue stats |
| **First response time** (support) | Time from the conversation's first customer message to the first reply by a person (agent message), for conversations that reached a person. Bot replies do not count. Reported as median and 90th percentile. Time in `PENDING_CUSTOMER` is not counted. | support conversations (release 2) |
| **Resolution time** (support) | Time from the first customer message to the move to `RESOLVED`, for conversations resolved in the period, excluding time in `PENDING_CUSTOMER`. Median and 90th percentile; a reopened conversation counts once, to its final resolution. | support conversations (release 2) |
| **Bot-resolved share** (support) | Conversations resolved without ever reaching `WAITING_HUMAN`, divided by all resolved conversations in the period. | support conversations (release 2) |

## Rules

- A card with too little data (fewer than 5 items in the period for medians and shares) shows "Not enough data" instead of a number.
- A card whose source fails shows an error on that card only.
- Changing a definition means changing this file in the same commit.
