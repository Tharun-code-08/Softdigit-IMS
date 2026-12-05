# Platform Control Center: release 6, AI Command Center

Date: 2026-12-05. Platform admins can see what AI costs and how well it works across every tenant, set monthly budgets with alerts, stop AI in an emergency, prefer the backup provider during an outage, and pause, reduce or cap one tenant's assistant.

Each point says whether it is **verified** (run in a test or read in code), an **assumption**, or a **decision**.

## What shipped

### Usage report: `GET platform/ai-usage`

- **Range.** Accepts `from` and `to` (whole UTC days, inclusive, up to 366 days) or `days` (7, 30 or 90). The `days` form is unchanged, so the overview card keeps working (**verified**).
- **What it reports.** Everything comes from `ai_usage_logs` and `assistant_feedback`:
  - requests (questions answered and provider calls);
  - input, output, cache-read and cache-write tokens;
  - estimated cost;
  - cost by day, tenant (top 10), model, provider and purpose (assistant, WhatsApp, support);
  - error rate, timeout rate, and latency (average, median, 95th percentile);
  - cache hit rate;
  - turns answered by the backup provider;
  - cost and error rate per prompt version and model, with thumbs-up rates;
  - this month's budget use, the remaining budget, and each tenant's use of its cap;
  - the pricing table's version and the date its rates were last checked.
- **How it counts.**
  - A question is the first row of a turn (round 0 of attempt 1). Failure, timeout and duration are written there.
  - Cache hit rate is cache-read tokens divided by all prompt tokens (uncached input plus cache reads and writes).
- **Costs are labelled as estimates.**
  - The report says `costBasis: "estimated"`.
  - Calls priced at the dearest rate (an unpriced model, or a call with no usage figures) are counted separately.
  - Calls priced with an older table, or before prices were recorded, are listed by pricing version.
- **No message text (verified).**
  - The report and controls view are built only from aggregate queries. No query reads a message, prompt or reply.
  - The e2e test sends messages containing a marker word, then checks the marker never appears in the report, the controls view, the tenant view or the audit rows. It also checks that none of them has a `body`, `text`, `content`, `prompt`, `reply`, `systemPrompt` or `apiKey` field.
- **Route move.** The route moved from the overview module into the new `platform-ai` module. Its path and its old fields are the same.

### Pricing configuration

- **Where rates come from.**
  - The built-in rates are in `apps/api/src/modules/agent-platform/ai/usage/model-cost.ts`, versioned by `PRICING_VERSION`.
  - `AI_MODEL_PRICES` overrides them per model.
  - Each usage row stores the version it was priced with.
- **When they were checked.** `PRICING_CHECKED_ON` (new, `2026-12-04`, the date of the last change to the table) is the day the built-in rates were last checked. **Change it together with `PRICING_VERSION` whenever a rate changes.**
- **In the Command Center.** The page lists every rate and marks overrides.
- **Reconciliation (verified).** The e2e test writes rows priced with `callCostMicros` on a day nothing else uses. The report's total equals the sum of those prices, as do the purpose split and the day split.

### Guardrails (`AiGuardrailsService`)

Every AI path asks `gate(purpose, company)` before calling a provider: the in-app assistant, WhatsApp, WhatsApp conversation summaries and the support bot.

| Control | Effect |
|---|---|
| **Emergency stop**, separately for the tenant assistant and the support bot | The assistant replies "The AI assistant is paused right now…" and the app reports it unavailable. Support messages go straight to the human queue. |
| **Global monthly budget** (all purposes) | Once reached, both stop as above. |
| **Assistant budget** (in-app and WhatsApp) | Stops the assistant only. |
| **Support budget** | Stops the support bot only; customers go to a person. When not set, `SUPPORT_AI_MONTHLY_CAP_CENTS` applies, as before. |
| **Per tenant: paused** | That tenant's assistant answers nothing. |
| **Per tenant: reduced service** | No photos or PDFs, and a daily question cap for the whole workspace (default 20, set platform-wide). |
| **Per tenant: monthly cost cap** | Lowers the tenant's monthly cost limit. It never raises a limit the tenant or the environment set. |
| **Prefer backup provider** | Turns go to `AI_FALLBACK_PROVIDER` first, for an outage of the main provider. It has no effect without a backup set up, and the page says so. |
| **Alerts at 70, 85 and 100 percent** | A platform notification for each budget and each tenant cap. 85 and 100 percent are also emailed to the platform admins. Only the highest level reached is sent, once a month. |

- **Budget months** follow the calendar month in India time, the same month as the personal allowance and the old support cap.
- **Support always reaches a person (verified).** The emergency stop, an exhausted support or global budget, and a provider outage each move the conversation to `WAITING_HUMAN` with no provider call.
- **The tenant allowance and the support budget are independent (verified).**
  - With the assistant budget at zero, the support bot still answers.
  - With the support budget at zero, the assistant still answers.
  - With the global budget at zero, both stop.
  - A tenant pause does not stop the support bot (**decision**: support is SoftDigit's cost, and a customer whose assistant is paused may need help most).
- **How quickly a change applies.** Settings are cached for 15 seconds and month spend for 30 seconds in each API instance. A change reaches every instance within 15 seconds; the instance that saved it applies it at once. A budget can be overrun by at most 30 seconds of traffic per instance. This is a **decision**: it trades exactness for one aggregate query per 30 seconds instead of one per question.
- **Alert timing.** Alerts are checked in the background after an AI call, at most every 5 minutes per instance, or at once with `POST platform/ai/alerts/check`. With no AI traffic, spend does not change, so no alert is missed. Two instances checking at the same moment could rarely send a duplicate notification; the notification service's duplicate check is not locked (**known limit**).

### Controls API (platform admins only)

| Endpoint (`platform/...`) | Notes |
|---|---|
| `GET ai/controls` | Shows: <br>• the controls, with who changed them last <br>• the effective support cap and where it comes from <br>• providers, by name and model only <br>• provider circuit state on this instance <br>• the pricing table <br>• every tenant with its own setting |
| `PUT ai/controls` | Replaces the whole set. Turning an emergency stop on or off is audited as `platform_ai_emergency_stop`; any other change as `platform_ai_controls_set`. |
| `GET ai/tenants/:companyId` | One tenant's setting and its use of a platform cap this month. |
| `PUT ai/tenants/:companyId` | Mode and cap. Audited as `platform_ai_tenant_set` and copied to the tenant's audit log without the reason (**verified**). Back to normal with no cap removes the setting. |
| `POST ai/alerts/check` | Runs the alert check now. |

- **Every change:**
  - needs a reason (3 to 500 characters) and a `requestId`;
  - repeated with the same id, returns the first result and changes nothing more (**verified**);
  - repeated with the same id but a different payload, is refused with 409 (**verified**);
  - is written under a database lock, so concurrent edits apply one after the other.
- **Who can change what (governance).**
  - **Platform budgets and controls:** only the platform admins (`PLATFORM_ADMIN_EMAILS`), through the guard every platform route uses. A tenant user gets 403 on every route (**verified**).
  - **Models:** tenants' own AI settings already allow only priced models and can only tighten limits (existing code, unchanged).
  - **Provider keys** live only in the server environment. No API sets, returns or logs them, and the controls view returns provider names and models only (**verified**: its `providers` object has exactly the listed keys).

### Usage log changes (migration `20270320000000_ai_command_center`)

1. **WhatsApp purpose.**
   - `AiUsagePurpose` gains `WHATSAPP`. WhatsApp turns and their conversation summaries are now recorded under it. Until now they were recorded as `ASSISTANT`, so the report could not tell them apart.
   - Tenant limits and personal allowances count both `ASSISTANT` and `WHATSAPP` (`COUNTED`), so nobody's limit changes.
   - Rows from before this release stay `ASSISTANT`.
2. **`ai_usage_logs.failed`.**
   - The turn failed and the person got the fallback reply. It is set by the assistant (in-app and WhatsApp) and by the support bot.
   - The support bot now writes a zero-cost row for a failed or timed-out turn, so its error rate is measured.
   - Rows from before this release are `false`: history before it shows no errors.

### Admin app

- **AI → Command center** (`/ai`):
  - range picker;
  - an alert banner while an emergency stop is on, a notice while the backup is preferred or the provider is failing;
  - budget meters with the 70 and 85 percent marks;
  - stat tiles;
  - cost by day, by purpose, top tenants, by model and provider;
  - prompt and model versions with feedback;
  - tenants with their own setting;
  - providers and pricing.
- **Dialogs:**
  - **Emergency stop:** choose what to stop, type `STOP`, give a reason.
  - **Resume.**
  - **Budgets and controls:** amounts in dollars, sent as cents.
  - Each dialog keeps one `requestId` for its life, so a retry after a network error cannot apply a change twice (**verified** in vitest).
- **Tenant → AI allowance:** a new **Platform AI setting** card shows the tenant's mode, cap and use, with a dialog to change them.
- **Overview AI card:** now labelled as estimated, counts WhatsApp in "Assistant", and links to the Command Center.

## Blueprint items not done in this release

These are **not built**:

- **Controlled rollout with rollback, and regression checks for prompts.**
  - Prompt and model versions are tracked and compared on the Command Center, with error rate, cost and feedback per version.
  - There is no platform mechanism to send a share of traffic to a new prompt, or to run a fixed evaluation set before a change. Tenant prompts already keep a version history (`ai_prompt_history`), and writing an older body back is the rollback.
  - A rollout system needs a decision on how prompts are owned (platform-wide or per tenant) and an evaluation set to check against.
- **Global rate and concurrency limits.**
  - Existing limits:
    - one question at a time per person (the allowance hold);
    - the tenant's daily question limit;
    - reduced service's daily cap;
    - per-route throttles.
  - There is no platform-wide cap on concurrent provider calls. A correct one needs a shared counter (Redis) across instances. This belongs with release 7 (system operations).
- **Provider availability trends across instances.** The circuit breaker is per instance and in memory. Trends come from the `failed` and `timedOut` rows by day, which only begin with this release.
- **Support latency.** The support bot does not record a turn duration, so its latency shows as "—". Its error and timeout rates are measured.

## Verification (run on 2026-12-05)

| Check | Result |
|---|---|
| API `tsc --noEmit`, eslint on changed files | pass |
| API unit tests (`npx jest`) | 450 suites passed, 1 skipped; 3,865 tests passed, 10 skipped (skips existed before). New: `ai-guardrails.spec.ts` (11 tests), 2 failover tests. |
| API e2e `platform-ai` (new) | 8 tests passed. Covers: <br>• the 403s <br>• reconciliation <br>• the emergency stop <br>• independent budgets <br>• the provider outage <br>• tenant pause, cap and idempotency <br>• alerts <br>• no message text |
| API e2e: platform-overview, support-chat, every assistant suite (actions, allowance, allowance-admin, chats, drafts, feedback, files, stock-tools, stream), whatsapp-files, rls-coverage, platform-admin-access, platform-users, platform-lifecycle, platform-subscriptions, mobile-session-rules, mobile-workspaces | all passed (20 suites with platform-ai) |
| Probe (reverted) | With the in-app gate bypassed, 3 of the 8 `platform-ai` tests failed. |
| Admin `tsc`, eslint, vitest | pass; 23 files, 147 tests. New: `release6.test.tsx`, 7 tests. |
| Screenshots (Playwright, mocked API) | Command center (normal and emergency stop), emergency stop dialog, budgets dialog, tenant AI card and dialog; desktop and phone, light and dark |

**Test fix found on the way.** `support-chat.e2e-spec.ts` relied on the default $25 support cap.

- The shared test database keeps every run's support spend for the month. After a few runs, the spend went over the cap, and the bot handed every chat to a person.
- It failed the same way on the code before this release. The test now sets an explicit large cap.

**Not run:**

- the full API e2e suite (204 suites; only the ones above);
- the mobile app;
- Playwright against a real API.

## Rollout and rollback

1. Deploy the API with the migration, then the admin app. The old admin build keeps working: `ai-usage` keeps its fields, and every other route is new.
2. **No controls are set by default.** There is no stop, no budget and no tenant setting, and the support cap stays `SUPPORT_AI_MONTHLY_CAP_CENTS`. Behaviour is unchanged until an admin sets something.
3. **Recommended first step:** set the global and assistant budgets from the last 30 days' cost on the Command Center.
4. **Rollback:**
   1. Deploy the previous API build.
   2. Run the rollback SQL at the end of the migration, which moves `WHATSAPP` rows back to `ASSISTANT` (the previous build cannot read the new value) and drops `failed`.
   3. Saved controls stay in `system_settings` and are ignored by the previous build.

## Files

- **API, new:**
  - `src/modules/agent-platform/ai/usage/ai-guardrails.service.ts`, its spec, and `guardrails.mock-spec.ts`;
  - `src/modules/platform-ai/` (controller, service, DTOs, module);
  - `test/platform-ai.e2e-spec.ts`;
  - migration `20270320000000_ai_command_center`.
- **API, changed:**
  - `ai-orchestrator.service.ts` (gate, WhatsApp purpose, `failed`);
  - `summarization.service.ts`;
  - `usage-limit.service.ts` (`COUNTED`, `failed`);
  - `user-allowance.service.ts`;
  - `model-cost.ts` (`PRICING_CHECKED_ON`, `pricingTable`);
  - `fallback.provider.ts` and `ai-provider.factory.ts` (prefer backup);
  - `agent-platform.module.ts`;
  - `support-bot.service.ts` (gate, failed-turn rows);
  - `support-chat.module.ts`;
  - `platform-audit.service.ts` (3 actions);
  - `platform-overview` controller and service (route moved);
  - `app.module.ts`;
  - the route table spec;
  - `schema.prisma`;
  - the orchestrator and assistant specs;
  - `test/support-chat.e2e-spec.ts`.
- **API, removed:** `support-chat/support-cost.ts`. Its cap moved into the guardrails, and nothing else used it.
- **Admin, new:**
  - `lib/ai-api.ts`;
  - `components/AiControlsDialogs.tsx`;
  - `pages/ai/AiCommandCenterPage.tsx`;
  - `pages/release6.test.tsx`.
- **Admin, changed:** `App.tsx`, `lib/navigation.ts`, `lib/overview-api.ts`, `pages/overview/OverviewPage.tsx`, `pages/AiAllowancePage.tsx` and its test.
- **Docs:** this file; `route-matrix.md` regenerated (130 routes).
