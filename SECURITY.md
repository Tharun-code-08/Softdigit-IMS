# Security Policy

## Supported versions

Security fixes go into the latest code on the `deploy` branch, which is the only supported
version. Self-hosted deployments should track it.

## Reporting a vulnerability

Please do not report suspected vulnerabilities in public issues, pull requests or discussions.

Report them privately through GitHub:
**[Report a vulnerability](https://github.com/Tharun-code-08/Softdigit-IMS/security/advisories/new)**
(the repository's **Security** tab → **Report a vulnerability**).

Include:

- the affected component or endpoint
- steps to reproduce
- expected and actual behaviour
- the potential impact
- relevant logs or screenshots, with secrets and personal data removed

Do not include passwords, API keys, tokens, database credentials, customer records or other
sensitive data.

You can expect an acknowledgement within a few days. We will keep you updated while we
investigate, and credit you in the fix if you wish.

## Scope

In scope: the code in this repository, including the API, web app, admin console, mobile
app and deployment tooling.

Out of scope: vulnerabilities in third-party dependencies with no demonstrated impact on
this project (report those upstream), and findings that need physical access or an
already-compromised administrator account.

## Security expectations

SoftdigitIMS is a multi-tenant ERP and inventory system. Changes must preserve:

- tenant isolation (row-level security and shop checks)
- role-based authorization
- secure authentication and session handling
- auditability of sensitive operations
- protection of secrets and production configuration
- safe handling of uploaded files and generated documents

## Dependency vulnerabilities

Third-party packages are watched by Dependabot (weekly, `.github/dependabot.yml`) and by `npm audit` in CI: the
**Dependency audit** job fails the build when a production dependency has a known **high** or **critical**
vulnerability (`npm audit --omit=dev --audit-level=high`).

Once a vulnerability in a dependency we ship is known, it is fixed (upgraded, patched, replaced, or shown not to
affect us, with the reason recorded in the pull request) within:

| Severity (GitHub advisory / CVSS) | Fixed within |
|---|---|
| Critical (9.0-10.0) | 7 days; 48 hours if it is being exploited or reachable without signing in |
| High (7.0-8.9) | 30 days |
| Moderate (4.0-6.9) | 90 days, or the next planned upgrade of that package |
| Low (below 4.0) | Next planned upgrade |

Development-only tools (build, test and lint packages that never reach a server or a user's device) follow the same
table but may wait for the next routine upgrade when the issue cannot be triggered from our own code. Mobile
packages pinned by the Expo SDK are upgraded with the SDK (see `.github/dependabot.yml`); a critical or high
finding there is a reason to do the SDK upgrade early.

## Anti-automation

How sign-in, password reset and one-time codes are protected against guessing and credential stuffing (rate limits,
lockouts, captcha) is described in `docs/trust/anti-automation.md`.
