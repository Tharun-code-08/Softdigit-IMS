# Platform Control Center: release 5, users, account recovery and support access

Date: 2026-12-05. Platform admins can find any person across tenants, see their workspaces, roles, two-step status and open sessions, unlock sign-in, reset two-step sign-in, end every session, and start, watch and end support access from the Control Center.

Each point says whether it is **verified** (run in a test or read in code), an **assumption**, or a **decision**.

## What shipped

### User directory (`modules/platform-users/`)

| Endpoint (`platform/...`) | Notes |
|---|---|
| `GET users?search&state&companyId&cursor&take` | Name or email, case-insensitive. `state`: `locked`, `mfa_on`, `mfa_off`, `inactive`. Cursor paging, 100 at most. Throttled at 60 a minute. |
| `GET users/:userId` | The account, each membership with its company, role and status, two-step status (method, backup codes left, trusted devices), up to 50 open sessions, and the last 20 SoftDigit actions on the account. Audited as `platform_user_view` (platform trail only). |
| `POST users/:userId/unlock` | Clears a sign-in lockout. 409 `NOT_LOCKED` when the account is not locked. |
| `POST users/:userId/mfa/reset` | Needs the person's email typed (`confirmEmail`, any case). Removes the authenticator, backup codes and trusted devices, ends every session, and sends the person to the security step. 409 `MFA_NOT_ENABLED` when two-step is off. |
| `POST users/:userId/sessions/end` | Ends every session in every workspace. Access tokens stop at once (see below). |

- **One person, several workspaces (decision).** The directory lists people (`users`). Each workspace and the role in it come from `company_memberships`, shown on the detail page.
- **What is never returned (verified in e2e):** password hash, two-step secret, refresh token hashes, backup code hashes, the raw user agent. Network addresses are shortened to their network (`203.0.113.x`, the first three IPv6 groups). This is a **decision**: enough to tell one office from another country, without showing an exact address.
- **Every action:**
  - needs a reason (3 to 500 characters) and a `requestId`; a repeat with the same id returns the first result (`replayed: true`) and does nothing more (verified);
  - is refused on your own account (409 `SELF_ACTION`) and on a deleted account (409 `USER_DELETED`);
  - goes through the existing auth services: `AuthService.unlockAccount`, `AuthService.endEverySession`, `MfaService.resetBySupport`;
  - is written to the platform trail (`platform_user_unlock`, `platform_user_mfa_reset`, `platform_user_sessions_end`) with the reason, and copied to the audit log of each company where the person is an active member. The tenant copy does not contain the reason (verified);
  - sends the person a security email: "sign-in unlocked", "two-step sign-in reset" or "signed out everywhere", each saying SoftDigit support did it, never why.
- **How the write is ordered.** The request id is locked for the whole transaction. The action runs inside it; if it fails, nothing is stored and a retry runs it again. The audit and email follow the commit.

### Access tokens stop at once (`users.sessions_revoked_at`)

- Ending sessions revokes the refresh sessions, but an access token used to stay valid for up to 15 minutes (`JWT_ACCESS_EXPIRES`).
- `endEverySession` now also sets `users.sessions_revoked_at`. `JwtStrategy` already loads the user row on each request, so it refuses any token issued in an earlier whole second, with no extra query. **Verified:** the web token and the phone's access token get 401 right after the action, and the phone cannot refresh. **Probe:** with the check removed, that test failed.
- The comparison uses whole seconds, so a token issued in the same second as the cut-off is accepted. That is a known limit, accepted as negligible.
- Ending every session also forgets remembered phones, step-up keys, trusted two-step devices and push registrations, as "sign out everywhere else" already did for the other devices.
- The tenant admin's own "end this member's sessions" is unchanged: it ends sessions in one company only and does not set the cut-off.

### MFA reset asks for enrolment again

- The account is moved to the security step (`onboardingStage = SECURITY`, returning to where it was). **Verified:** the next password sign-in succeeds, and then every other route answers 403 `ONBOARDING_INCOMPLETE` until two-step is set up again.
- Google and phone sign-ins keep their existing rule: they ask for two-step only when the person turned it on. So after a reset, someone who signs in with Google is not forced to enrol again. This is **existing behaviour, unchanged**.

### Support access in the Control Center

Built on the existing support sessions: an admin asks, the tenant's administrator approves in the web app, and the admin activates and reads in the web app. The scope stays read-only products, as before.

| Endpoint (`platform/...`) | Notes |
|---|---|
| `GET support-sessions?status&companyId&mine&cursor` | Every session across tenants. `active`: approved or active, inside its window. `pending`: waiting for the tenant. An open session past its end shows as expired. |
| `GET support-sessions/:id` | The session and every recorded read (latest 200). |
| `POST support-sessions` | Purpose, justification, `durationMinutes` of 30, 60, 120 or 240, and `requestId`. The scope is fixed to `product:read`. Goes through the existing `SupportSessionService.request`, so the tenant is emailed and audited as before. Audited as `platform_support_session_request`. |
| `POST support-sessions/:id/end` | Any admin can end any pending, approved or active session, with a reason. The tenant's administrators are emailed. Audited on both trails. 409 `SUPPORT_SESSION_CLOSED` when it has already ended. |

- **Short windows (decision).** The Control Center offers 30 minutes to 4 hours. The existing route still accepts up to 8 hours, unchanged, for the web app's form.
- **Always visible.** While the signed-in admin has open access, every Control Center page shows a banner with the tenant, the end time and an "End now" button. It refreshes every minute and when the window gets focus. The web app already showed a banner during access.
- **No invisible impersonation.** Nothing here signs in as the customer. Access stays the existing narrowed, read-only header (`X-Support-Session-ID`), approved by the tenant and recorded per read.

### Admin app

- **Users** (Customers group): search, a state filter kept in the address, badges for locked, two-step, inactive or deleted, and platform admin.
- **User page:**
  - the account, workspaces with the role in each, open sessions and the "Done by SoftDigit" history;
  - action buttons only when they apply;
  - none on your own account.
- **Each action dialog:**
  - shows the person, their email and their workspaces with roles;
  - asks for a reason and keeps one `requestId` for its life;
  - for MFA reset, also needs the email typed.
- **Support access** (Security group): open, waiting and all, with reads counted. A session page shows the window, who approved it, the justification, every read and "End now".
- **Tenant pages:** a new **People** tab (that tenant's people) and a **Support access** tab with "Request access".
- `VITE_WEB_URL` (optional, http or https only) adds a link to the web app's Support access page for activating an approved session.

### Web app

- The support banner's button used to say "End local session" and only cleared the browser tab: the access stayed open on the server until it expired. It now ends the session on the server (`POST support-sessions/:id/end`), then forgets it in the tab, even if the server says it had already ended. **Verified** in vitest.

## Fixes found on the way

1. **Asking for support access from the web app always failed (pre-existing).**
   - `POST support-sessions` created the row, then wrote the tenant's audit row from the admin's own company scope. Row-level security refused it, and the request returned `DATABASE_ERROR`.
   - This is the same pattern release 4 fixed for activate, expiry and end. It is now written with system access.
   - **Verified:** returns 201 with one `SUPPORT_SESSION_REQUESTED` row. **Probe:** without the fix, the same request returned 400 `DATABASE_ERROR`.
2. **A stale overview test.** Release 4 split "billing stopped" from "suspended" on the overview, but the release 3 e2e test still added up only three buckets. It passed only while the test database had no billing-suspended company. It now adds all four.

## Migration

- **`20270310000000_platform_user_actions`**
  - Adds the nullable `users.sessions_revoked_at`. No backfill.
  - Rollback: deploy the previous build (it ignores the column), then drop it (SQL at the end of the file).

## Rollout and rollback

1. Deploy the API with the migration, then the admin and web apps. Older admin and web builds keep working: every route is new, and the web change is client-only.
2. Optionally set `VITE_WEB_URL` for the admin build.
3. **Rollback:** deploy the previous API build.
   - Access tokens issued before an "end every session" would again live out their 15 minutes.
   - The web app's support request would fail again.

## Known limits

- **Role model.** There are still two allowlisted admins and no permission bundles (blueprint section 8, "future role model"). Every admin can do every action here.
- **Ending one session.** There is no single-session action here: only "end every session". Tenant admins can still end one session of their members in the web app.
- **Session location.** Only the shortened address is shown. There is no geolocation, because none is collected.
- **Support scope** is still read-only products (`product:read`). Wider scopes need a decision on what support may read.
- **Activation happens in the web app**, because that is where the data is read. The Control Center starts, watches and ends access.
- **Mobile.** No mobile change. The mobile API shape is unchanged. Its tokens are refused after "end every session" like any other (**verified** in e2e on the mobile routes). That the phone app then shows its sign-in screen is an **assumption** from its existing 401 handling; the app was not run.
- **"Used by" in the route matrix** lists `web` for `platform/users` and `platform/support-sessions` routes. These are false matches on the web app's own `/users` and `/support-sessions` paths.

## Verification (run on 2026-12-05)

| Check | Result |
|---|---|
| API `tsc --noEmit` | pass |
| API unit tests (`npx jest`) | 449 suites passed, 1 skipped; 3,852 tests passed, 10 skipped (skips existed before) |
| API e2e `platform-users` (new) | 7 tests passed |
| API e2e: account-security, api-keys, auth-csrf, mobile-session-rules, mobile-workspaces, multi-workspace-isolation, platform-admin-access, platform-lifecycle, rls-coverage, support-chat, workspace-switch, platform-overview | all passed (13 suites with platform-users: 84 tests) |
| Probes (reverted) | Access-token check removed: e2e failed. Support request audit unwrapped: the web app's request returned `DATABASE_ERROR`. |
| Admin `tsc`, eslint, vitest | pass; 22 files, 140 tests |
| Web `tsc`, eslint on changed files, vitest | pass; 237 files, 1,233 tests |
| Screenshots (Playwright, mocked API) | users, user page, MFA reset dialog, support access list, support session, request dialog; desktop and phone, light and dark |

**Not run:**

- the full API e2e suite (only the suites above);
- the mobile app;
- Playwright end-to-end against a real API.
