# Platform Control Center: release 2, Support Center (text)

Date: 2026-12-05. A support chat in the web app, answered first by an AI assistant, and an inbox in the Control Center where a platform admin watches every chat, takes one over, replies and hands it back. Text only; attachments are a later release.

Each point says whether it is **verified** (run in a test or read in code), an **assumption**, or a **decision**.

## What shipped

### For customers (web app)

- **Support chat panel** (`apps/web/src/components/support/SupportChat.tsx`). It opens from Help & Support ("Open support chat"). While a chat is in progress, a "Support" button at the bottom left brings it back, with a dot for a new reply. The assistant keeps the bottom right.
- **What the panel shows and does:**
  - Before the first message, it says that replies may come from an AI first, that a person can join, and not to share passwords, card numbers or one-time codes.
  - A status line for every state, saying who is answering.
  - **Response expectation.** Once a chat is handed over, the panel shows the 30-day median first-response time. With fewer than 5 samples it makes no promise.
  - **"Talk to a person"** is always offered while the assistant is answering. Before the first message it marks that message for a person.
  - **Delivery states.** A message shows "Sending…" until saved. A failure shows "Not sent. Retry"; the retry reuses the same key, so it never sends twice.
  - **Drafts.** The unsent text is kept in the tab across reloads and removed on sign-out.
  - **"My question is answered"** resolves the chat. A resolved chat offers a 1 to 5 rating and "Reopen" for `SUPPORT_REOPEN_DAYS`. Writing again after resolving starts a new chat.
  - **Polling** for new messages: every 3 seconds while open, every 15 seconds while closed with a chat in progress, never in a hidden tab.
- **Off by default.** The panel appears only where the company has the `support-chat` feature flag; otherwise every `/support` route returns 403 `SUPPORT_CHAT_OFF`.

### For platform admins (Control Center)

- **Inbox** (`/support`) has six queues, each with a count:
  - Needs attention: handed over and waiting for a person.
  - Bot handling.
  - Unassigned.
  - Mine.
  - Pending customer.
  - Resolved.
- **Inbox list and tools:**
  - The list shows status, priority, a first-response clock (time left or "Overdue by"), who holds the chat, and the last message.
  - Search covers subject, company name or code, and customer name; filters cover priority and category. Paging uses a cursor.
  - The inbox refreshes every 10 seconds while visible.
  - **Sweep warning.** If the support sweep has not run for 15 minutes, a banner says so, because hand-overs and overdue alerts depend on it.
  - **Canned replies** are edited from the inbox and inserted into a reply. Inserting never sends; the admin reviews first.
- **Conversation page** (`/support/:id`):
  - Transcript, with the help articles the assistant cited.
  - A reply box, available once you hold the chat. A reply keeps one key until saved, so a retry does not send twice.
  - Internal notes, marked as never shown to the customer.
  - Customer and company context: name, email, role, earlier chats, plan, subscription and trial, and a link to the tenant.
  - Priority and category.
  - The event timeline.
  - Checks for new messages every 3 seconds; anything new reloads the page data.
- **Actions:**
  - **Take over.** The assistant stops, and a reply it was writing is dropped.
  - **Hand back to assistant** (confirmation).
  - **Resolve** (confirmation, optional resolution category).
  - **Reopen.**
  - **Reassign to me** (confirmation and a required reason) when the other admin holds the chat.
- **Notification bell.** Support notifications link to the conversation.

## How it works

### Statuses

`BOT → WAITING_HUMAN → HUMAN ⇄ PENDING_CUSTOMER → RESOLVED → CLOSED`, with these extra moves:
- take-over from `BOT`;
- hand-back to `BOT` (admin only);
- reopen from `RESOLVED`: to `BOT`, or to `WAITING_HUMAN` if a person ever handled the chat.

Every move goes through `assertTransition` (`support-state.ts`); an illegal move is 409 `SUPPORT_INVALID_TRANSITION`. Only the sweep closes a chat.

### No late assistant reply after a take-over

**Verified** by the e2e test "drops a slow bot reply when an admin takes over". When the assistant's reply is ready, it is written in a transaction that:
1. locks the conversation row (`SELECT … FOR UPDATE`);
2. checks that the status is still `BOT` and that the `version` is the one it started from.

Every status or owner change increments `version` under the same lock. If anything changed, the reply is dropped and a `bot_reply_discarded` event is recorded, without the text.

On the same server, a take-over also aborts the reply in flight. On another server (several API instances), the abort does not reach it, but the version check still drops the reply. The test covers both cases.

**Probe:** with the lock-and-check removed, that test fails ("Expected: false, Received: true"). The guard was restored before commit.

### The assistant

- Uses the existing AI provider with its own versioned prompt (`support-prompt.ts`, `SUPPORT_PROMPT_VERSION`, recorded on each usage row).
- It has three read-only tools:
  - `search_help` searches the in-app help guides and cites their ids.
  - `account_facts` returns the company's plan, subscription status, trial end, active flag, shop count and the customer's own role. These come from the conversation's company and user, never from the model.
  - `escalate` hands the chat to a person.
- There are no write tools; any other tool name is refused.
- Customer text and help articles are treated as untrusted input in the prompt.
- **Help articles** are a copy of the web Help page guides (`help/articles.ts`). `articles.spec.ts` fails if the two differ in ids, titles or steps.
- **Hand-over to a person** happens, with the customer's message kept and a plain note to them, when:
  - the provider is not configured or is down;
  - the model has no price;
  - the monthly support budget is spent;
  - the call errors;
  - or it takes longer than `SUPPORT_BOT_TIMEOUT_SECONDS`.
- **Logging.** On a provider error only the error class is logged, because a provider error can quote the request.

### Cost

- `AiUsageLog.purpose` is new: `ASSISTANT` (default; the in-app assistant and WhatsApp) or `SUPPORT`.
- The per-user allowance and company quotas count `ASSISTANT` only, so support never uses up a customer's allowance. **Verified** in e2e.
- Support has its own monthly platform cap, `SUPPORT_AI_MONTHLY_CAP_CENTS`, over the same allowance month.
- **Decision.** The plan named a third purpose, `WHATSAPP`. It is not added: WhatsApp already shares the user allowance, so it stays `ASSISTANT`. Splitting it only for reporting can come with the AI Command Center (release 6).

### Notifications

- A hand-over creates a `SUPPORT` platform notification and emails the allowlisted admins.
  - The email holds the company name and a link (`ADMIN_PUBLIC_URL`), never the customer's words.
  - Repeats for the same chat are suppressed for 15 minutes.
  - High or urgent priority raises the severity.
- An overdue chat (past `SUPPORT_FIRST_RESPONSE_MINUTES` with no reply from a person) alerts once.

### The sweep

The sweep is BullMQ queue `support-sweep`, every 5 minutes, and can be turned off with `SUPPORT_SWEEP_ENABLED=false`. Each run:
1. moves a customer message the assistant never answered (older than `SUPPORT_STUCK_SECONDS`, for example after a restart) to a person;
2. sends the overdue alerts;
3. closes resolved chats past the reopen window;
4. applies retention (next section);
5. records when it last ran, which the inbox reads.

### Retention

- After `SUPPORT_RETENTION_DAYS` (default 365) from a closed chat's last message, its messages and notes are deleted, and its subject and rating comment are cleared.
- The conversation row, its events (with no text) and the audit trail stay, so counts and timings remain.

### Privacy and isolation

**Verified** in e2e:
- Internal notes are a separate table that only system access can read. No customer endpoint returns notes, events or the assignee.
- Another user in the same company gets 404 for someone else's conversation.
- Another company sees none of the conversation or message rows (forced row-level security).
- Events cannot be updated or deleted: there is no policy for either.
- A note writes the platform audit trail with no tenant copy (`tenantCopy: false`), so the company's own audit log does not reveal it.
- Admin actions write a support event and a `PlatformAuditLog` row. Neither holds message text: a reply records the message id only.
- Message text is not written to application logs. Sweep logs contain counts only.

### Mobile

No mobile change. The mobile API is untouched; `/support` is a new path.

## Configuration

All settings are optional and validated at start-up (`env.validation.ts`); each is also in `.env.example`.

| Setting | Default | Meaning |
|---|---|---|
| `SUPPORT_AI_MONTHLY_CAP_CENTS` | 2500 (USD 25) | Platform budget for the support assistant per allowance month. 0 sends every chat straight to a person. **Placeholder: choose a real figure.** |
| `SUPPORT_RETENTION_DAYS` | 365 | Days a closed chat's messages and notes are kept. **Confirm against your legal and business needs.** |
| `SUPPORT_FIRST_RESPONSE_MINUTES` | 240 | Time from hand-over to first reply before a chat is overdue. |
| `SUPPORT_REOPEN_DAYS` | 7 | Days a resolved chat can be reopened before it closes. |
| `SUPPORT_BOT_TIMEOUT_SECONDS` | 45 | Longest the assistant may take for one reply. |
| `SUPPORT_STUCK_SECONDS` | 120 | An unanswered customer message older than this goes to a person. |
| `SUPPORT_SWEEP_ENABLED` | true | The 5-minute sweep. Keep it on in production. |
| `ADMIN_PUBLIC_URL` | (unset) | Control Center address for links in hand-over emails. Unset: the email says to open Support in the Control Center. |

## Rollout

1. Deploy. Migration `20270224000000_support_center` only adds tables, enums, a column with a default, and policies. Nothing reads them until the flag is on.
2. Set `ADMIN_PUBLIC_URL` and a real `SUPPORT_AI_MONTHLY_CAP_CENTS`, and confirm the retention period.
3. Turn on `support-chat` for an internal tenant: Control Center, tenant, Feature flags. Have conversations end to end: the assistant answers, "Talk to a person", take over, reply, hand back, resolve, rate, reopen.
4. Check that the inbox shows no sweep warning, which means the worker is running.
5. Turn the flag on for a few friendly tenants, then more.

### Rollback

- Turn the flag off per tenant: the panel disappears and `/support` returns 403. Conversations stay.
- To roll back the code, deploy the previous build. The new tables are left unused.
- To remove the tables, see the note at the end of the migration. The `SUPPORT` value of `PlatformNotificationCategory` stays, because Postgres cannot drop an enum value.

## Known limits

- **Multiple API instances.** Aborting a reply in flight only works on the server that started it. Correctness does not depend on it, because the version check drops a late reply anywhere. On another server the provider call still runs to the end, and its cost is still recorded.
- **"Used by" in the route matrix.** It lists `web` for some `platform/support/...` routes. This is a false match on the customer paths that end the same way (`/reopen`, `/resolve`, `/messages`); the web app does not call platform routes.
- **The customer panel's expectation** is computed in each API process and cached for 5 minutes.
- **Not in this release** (as planned): attachments, server-sent events (the polling contract is ready for them), the mobile app's support screen, and support metrics on an overview (release 3).

## Verification (run on 2026-12-05)

| Check | Result |
|---|---|
| API `tsc --noEmit` | pass |
| API eslint on changed files | pass |
| API unit tests (`npx jest`) | 443 suites passed, 1 skipped; 3,830 tests passed, 10 skipped |
| API e2e `support-chat` | 9 tests passed |
| API e2e `rls-coverage`, `assistant-allowance`, `assistant-allowance-admin`, `platform-admin-access`, `assistant-stream`, `assistant-chats` | 38 tests passed |
| Admin `tsc`, eslint and vitest | pass; 19 files, 111 tests |
| Web `tsc` and vitest | pass; 234 files, 1,221 tests |
| Screenshots (Playwright, mocked API) | inbox and conversation at desktop and phone widths, light and dark; customer panel empty, with the assistant, and with the team, desktop and phone, light and dark |

Not run: the full API e2e suite (only the suites above), and the mobile app.
