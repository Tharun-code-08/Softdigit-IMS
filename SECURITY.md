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
