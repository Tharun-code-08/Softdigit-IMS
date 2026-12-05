# Platform Control Center: release 9, Mobile Support, Hardening and Rollout

Date: 2026-12-05. Blueprint phase K (mobile support integration and cross-client consistency) and the release 9 gate: cross-client consistency and production monitoring.

Customers can now:

- contact support from the phone app (More, then Contact support), in the same conversation as the web app's support panel, on the same endpoints;
- see a reply as new on both devices until they read it on either one;
- see incident updates and planned maintenance that affect their workspace on the phone, as on the web;
- be told on the phone's sign-in screen when their workspace has been suspended.

Platform admins get an alert when support chats wait too long for a person.

Each point says whether it is **verified** (run in a test or read in code), an **assumption**, or a **decision**.

## What shipped

### One read marker for web and mobile (API)

- **New column** `support_conversations.customer_read_at`: the newest message the customer has seen, on any device.
  - The migration sets it to each conversation's last message, so existing chats do not suddenly show old replies as new.
- **The customer view** of a conversation now includes `unread`: the replies from the bot, the team or the system that are newer than the marker.
- **`POST support/conversations/:id/read { messageId }`.**
  - The marker only moves forward. A slower device reporting an older message cannot make replies unread again (verified by e2e, and by a probe: removing the forward-only condition made the test fail).
  - It does not touch `version`, so reading never interferes with the bot-takeover check.
  - A message from another conversation, or another person's conversation, returns 404.
- **Sending a message** also moves the marker: writing back means the person has seen everything before it.
- **`GET support/unread`** returns `{ available, conversationId, status, unread }` for the launcher badge.
  - It holds no message text (verified).
  - It reports `available: false`, without an error, when support chat is off or during a support access session.
- **Unchanged:** every route still acts only on the caller's own conversation.

### Web app

- The support launcher's "new reply" dot now comes from the server's `unread`, not from a value kept in the browser tab. Opening the panel marks the newest message read on the server.
- The old tab-only key is still removed on sign-out, for sessions that started before this release.

### Mobile app

- **Contact support** (`app/(app)/support.tsx`), reached from More.
  - **Same wording as the web:** the status line, the disclosure shown before the first message (AI first, a person can join, never share passwords, card numbers or one-time codes), "Talk to a person", "My question is answered", reopen, and a 1 to 5 rating.
  - **Polling:** every 3 seconds while the screen is in front and the app is open. Nothing polls in the background except the More tab badge, every 60 seconds while the app is in front.
  - **Connection loss.** Each message gets a UUID made on the phone and keeps it on every retry, so the server stores it once (verified by e2e: the same key sent twice gives one message).
    - A failed message shows "Not sent. Tap to retry".
    - Failed messages are re-sent with their original keys when the connection returns.
  - **Unread.** The screen marks the newest message read while it is on screen; the More tab shows the server's count as a badge.
- **Nothing sensitive is kept on the phone (decision).**
  - The draft and unsent messages are kept in memory only (`store/supportStore.ts`). They are gone when the app closes.
  - They are cleared on sign-out (`clearLocalSession`, verified by a unit test and a probe) and on every workspace switch or invitation join (verified), because each workspace has its own conversation.
  - Support queries are not in the persisted query keys, so no message text is written to disk.
- **Service notices** (`components/ServiceNoticeBanner.tsx`): the same `status/notices` data and dismissal keys as the web. One notice at a time under the header, hidden while offline (the offline bar takes that place). Dismissal lasts until the app restarts.
- **Suspended workspace.** A 403 `WORKSPACE_SUSPENDED` signs the person out and the sign-in screen says "This workspace has been suspended. Contact SoftDigit support.", the same text as the web. This was deferred from release 4. Sign-in itself already showed the server's message.
- **Mobile API.** No existing route changed shape; the mobile app uses only added routes and fields.

### Production monitoring

- **New alert rule `support_overdue`** in the release 7 alert engine: WARNING when 3 or more chats are waiting for a person past their first-response time, linking to the support inbox. Like every rule, it must hold for two checks in a row, and it can be tuned or turned off on the System health page.
- **What is watched in production, all in the Control Center:**

  | Signal | Where |
  |---|---|
  | Dependency checks (database, Redis, queues, AI provider) | System health, alert `component_down` |
  | Queue backlog, failures and missing workers | Queues, alerts `queue_*` |
  | Server resources | System health, alerts `cpu_pct`, `memory_pct`, `disk_free_pct`, `db_storage_pct` |
  | Refused admin requests and sign-in spikes | Security, alerts `platform_denied_hour`, `sign_in_failures_hour` |
  | Support backlog | Support inbox, alert `support_overdue` |
  | AI spend and the support budget | AI Command Center |
  | Errors with request IDs | Sentry when `SENTRY_DSN` is set; Trace in the Control Center |

## Staged rollout (blueprint "How to ship")

Support chat is behind the per-workspace feature flag `support-chat`. The phone shows Contact support only where the flag is on (`GET support/unread` returns `available`).

| Stage | Who | Move on when |
|---|---|---|
| 1. Internal | SoftDigit's own workspace | A week with no `support_overdue` alert left unanswered, the bot answers help questions, and takeover works from web and phone |
| 2. Limited | 5 to 10 friendly workspaces, on web and the new phone build | Two weeks: first-response time within target, no duplicate messages reported, support AI spend within `SUPPORT_AI_MONTHLY_CAP_CENTS` |
| 3. General | Every workspace | Turn the flag on platform-wide |

**Rollback at any stage:** turn the flag off for the affected workspaces (the Feature flags page in the Control Center, or its kill switch). The phone hides Contact support within one badge poll (60 seconds), and the web panel after its availability check expires (5 minutes). Conversations stay stored.

## Blueprint items not done in this release

- **No push notification when the team replies.** The phone badge polls every 60 seconds while the app is open. A push needs the agent reply to call the existing push service with a deep link to `/support`, without the message text.
- **No phone screenshots.** No device or emulator in this environment. The screen was checked with the type checker and lint only.
- **Attachments** (blueprint 5.9) are still not built.
- **Granular admin roles, public status page, automated categorisation** (P2) are not built.
- **Production monitoring is defined, not observed.** The gate needs a real deployment to watch.

## Verification (run on 2026-12-05)

| Check | Result |
|---|---|
| API `tsc --noEmit`, eslint on changed files | pass |
| API unit tests (`npx jest`) | 459 suites passed, 1 skipped; 3,925 tests passed, 10 skipped (skips existed before). New `support_overdue` rule test. |
| API e2e `support-chat` | 10 passed, including the new test. That test covers: <br>• one conversation started on the phone and read on the web <br>• the shared unread count, with no text in the badge <br>• the forward-only marker <br>• writing back clears unread <br>• 404 for other conversations and messages, 400 for a malformed id <br>• colleague isolation <br>• `available: false` with the flag off <br>• the same client key from the phone stored once |
| API e2e regression (17 suites: account-security, api-keys, auth-csrf, mobile-session-rules, mobile-workspaces, mobile-invitations, mobile-phone-sign-in, multi-workspace-isolation, platform-admin-access, platform-lifecycle, platform-ops, platform-overview, platform-security-incidents, platform-users, rls-coverage, support-chat, workspace-switch) | 17 passed, 117 tests |
| Web `tsc`, eslint (support files), full vitest | pass; 238 files, 1,237 tests. The support chat tests cover the server-driven badge and marking read on open. |
| Mobile `tsc`, eslint, vitest | pass; 48 files, 291 tests. New: `support-chat.test.ts`, `service-notices.test.ts`, `session-cleanup.test.ts`. Additions to `client.test.ts`, `auth-rules.test.ts` and `session-switch.test.ts`. |
| Probes (reverted) | <br>• Removing the forward-only condition made the e2e test fail. <br>• Removing the support state clear from sign-out made the mobile test fail. |

**Not run:**

- the full API e2e suite;
- the admin app (no admin change in this release);
- the mobile app on a device or emulator;
- Playwright.

## Rollout and rollback

1. Deploy the API with migration `20270501000000_support_read_marker`, then the web app, then publish the phone build.
   - Older web builds keep working: they ignore `unread`.
   - Older phone builds have no support screen.
2. **Behaviour changes:**
   - The web dot follows the server marker, so a reply read on the phone no longer shows as new on the web.
   - A new alert rule is active at its default.
3. **Rollback:**
   1. Deploy the previous API and web builds. The previous phone build has no support screen to break.
   2. Drop the column with the SQL in the migration header.

## Files

- **API:**
  - migration `20270501000000_support_read_marker`, `schema.prisma`;
  - `support-chat.service.ts`, `.controller.ts`, `.dto.ts`;
  - `ops-alerts.service.ts` and its rules spec, `platform-health.service.ts`;
  - `test/support-chat.e2e-spec.ts`.
- **Web:** `api/support.ts`, `components/support/SupportChat.tsx` and its test, `lib/support-store.ts`.
- **Mobile, new:**
  - `app/(app)/support.tsx`;
  - `src/lib/support-chat.ts` and its test, `src/hooks/use-support.ts`, `src/store/supportStore.ts`;
  - `src/lib/service-notices.ts` and its test, `src/hooks/use-service-notices.ts`, `src/components/ServiceNoticeBanner.tsx`;
  - `src/lib/session-cleanup.test.ts`.
- **Mobile, changed:**
  - `app/(app)/_layout.tsx`, `src/components/AppMore.tsx`;
  - `src/lib/session-cleanup.ts`, `src/lib/session.ts`, `src/lib/auth/access-state.ts`, `src/api/client.ts`;
  - the tests `client.test.ts`, `auth-rules.test.ts`, `session-switch.test.ts`.
- **Docs:** this file, `findings.md`.
