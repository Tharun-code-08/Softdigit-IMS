# Anti-automation controls (ASVS V6.1.1)

How SoftdigitIMS slows down credential stuffing, password guessing and code guessing, with the values as configured in
the code on 3 December 2026. Change this page when a limit changes.

## Layers

| Layer | What it limits | Key | Default | Where |
|---|---|---|---|---|
| Global rate limit | Every API request | Client IP (`req.ip`, the real client behind Cloudflare and nginx: `trust proxy` = 1 hop) | 120 requests / 60 s (`RATE_LIMIT_GLOBAL_LIMIT`, `RATE_LIMIT_GLOBAL_TTL`) | `apps/api/src/app.module.ts` (`ThrottlerModule`, Redis storage so all API instances share counts) |
| Auth rate limit | Sign-in, MFA, reset, invitation and sign-up routes, per route | Client IP | 10 / 60 s by default (`RATE_LIMIT_AUTH_*`); stricter on routes that send email or SMS (5 / 60 s: password-reset request, phone and sign-up code requests, change password, sign out everywhere); 30 / 60 s on token refresh | `@Throttle({ auth: ... })` on each route, mostly `apps/api/src/modules/auth/auth.controller.ts` |
| Per-email sign-in lockout | Wrong passwords for one email address, from any IP | Email | 5 failures in a rolling 30 minutes lock that email for 15 minutes | `apps/api/src/common/guards/login-rate-limit.guard.ts` (Redis) |
| Per-account lockout | Wrong passwords for one account, at sign-in **and** on the change-password form | User id | Locks at `LOCKOUT_THRESHOLD` (5) failures for `LOCKOUT_DURATION_MIN` (15) minutes, doubling on each further lock up to 8x; the counter resets on success | `AuthService.recordFailedPassword`, `apps/api/src/modules/auth/auth.service.ts` |
| One-time codes | Guesses per issued code (MFA sign-in, password-reset OTP, phone sign-in email code, mobile sign-up code) | The challenge | 5 attempts, then the code is dead and a new one must be requested | `mfa.service.ts` (`MFA_LOGIN_MAX_ATTEMPTS`), `password-reset.service.ts`, `phone-sign-in.service.ts`, `mobile-signup.service.ts` |
| Captcha (Cloudflare Turnstile) | Bots on unauthenticated forms that create accounts or send messages: invitation accept, password reset, free-trial phone verification | The browser | Required when `TURNSTILE_SECRET_KEY` is set | `apps/api/src/common/security/turnstile.ts` |
| Login CSRF | Another site posting a sign-in form | Origin | Origin/Referer must be in `WEB_ORIGIN` (fails closed in production when it is unset) | `SameOriginGuard`, `apps/api/src/common/guards/csrf.guard.ts` |
| Edge | Volumetric attacks | Cloudflare | Cloudflare proxy in front of every host | Cloudflare dashboard (not in this repository) |

## Why these values

- **Lockout is per email and per account, not only per IP.** Credential stuffing spreads guesses over many IPs; the
  email/account counters stop a single account from being guessed whatever the source. The window is short (15
  minutes) so that an attacker cannot keep a real user locked out for long; repeated locks get longer.
- **Responses do not reveal whether an account exists.** Unknown email, wrong password and locked account answer
  with the same message (`auth.service.spec.ts`, "does not leak whether the account exists").
- **Common passwords are refused** when a password is set (`apps/api/src/common/auth/password-policy.ts`, a 10,000
  entry list), so the passwords an attacker tries first are not available to users.
- **MFA** is required for owner, admin and accountant roles (`MFA_REQUIRED_ROLES`); a guessed password alone does not
  open those accounts.

## Known limits

- Rate limits are per IP. A large botnet can stay under them; the per-email and per-account lockouts are the backstop.
- Turnstile only runs where `TURNSTILE_SECRET_KEY` is configured; check it is set in production.
- These controls were verified by unit tests and code review, not by a load test against production. The VAPT should
  try password spraying and OTP guessing against staging.
