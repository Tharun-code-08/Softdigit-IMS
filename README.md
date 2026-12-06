<p align="center">
  <img src="docs/screenshots/hero-banner.svg" alt="SoftdigitIMS — Inventory Management & ERP" width="100%" />
</p>

<p align="center">
  <a href="LICENSE"><img src="https://img.shields.io/badge/License-AGPL--3.0-818cf8?style=for-the-badge" alt="AGPL-3.0" /></a>
  <img src="https://img.shields.io/badge/Node-26%20LTS-5fa04e?style=for-the-badge&logo=nodedotjs&logoColor=white" alt="Node.js 26 LTS" />
  <img src="https://img.shields.io/badge/TypeScript-monorepo-3178c6?style=for-the-badge&logo=typescript&logoColor=white" alt="TypeScript monorepo" />
  <a href="CONTRIBUTING.md"><img src="https://img.shields.io/badge/PRs-welcome-34d399?style=for-the-badge" alt="PRs welcome" /></a>
</p>

<p align="center">
  <b>Open-source inventory management and ERP for Indian retail and distribution businesses.</b><br/>
  Procurement · Inventory · Sales · GST · Billing · Mobile · WhatsApp — in one multi-tenant platform.
</p>

<p align="center">
  <a href="#screenshots">Screenshots</a> ·
  <a href="#features">Features</a> ·
  <a href="#tech-stack">Tech stack</a> ·
  <a href="#architecture">Architecture</a> ·
  <a href="#getting-started">Getting started</a> ·
  <a href="#security">Security</a> ·
  <a href="docs/README.md">Docs</a>
</p>

---

## Screenshots

<p align="center">
  <img src="docs/screenshots/dashboard.jpg" alt="Dashboard with KPIs, stock movement charts and operational insights" width="90%" />
  <br/><sub><b>Dashboard</b> — KPIs, stock movement, top-selling products and operational insights</sub>
</p>

<p align="center">
  <img src="docs/screenshots/products.jpg" alt="Products master data with CSV import and stock status" width="90%" />
  <br/><sub><b>Products</b> — master data with bulk CSV import, validation and stock status</sub>
</p>

<p align="center">
  <img src="docs/screenshots/purchase-orders.jpg" alt="Purchase orders with status tracking" width="90%" />
  <br/><sub><b>Purchase orders</b> — procurement workflow from RFQ to goods receipt</sub>
</p>

<p align="center">
  <img src="docs/screenshots/login.jpg" alt="Sign-in with two-step verification" width="90%" />
  <br/><sub><b>Sign-in</b> — two-step verification with TOTP</sub>
</p>

> All screenshots use generated demo data.

---

## Features

### Procurement
- **Suppliers** — supplier master with contact and performance history
- **RFQs and supplier portal** — send RFQs, collect bids through a tokenised portal, compare quotes side by side
- **Purchase orders** — create, approve and track POs with approval workflows
- **Goods receipts** — receive against POs, including partial deliveries
- **Supplier bills and payments** — record bills, match them to receipts, track payment status

### Inventory
- **Transaction-safe stock ledger** — balances are maintained by PostgreSQL triggers, and negative stock is rejected by the database
- **Multi-plant, multi-warehouse** — plants, storage locations and stock transfers
- **Batch and serial tracking** — expiry dates and FEFO picking
- **Stock counts and adjustments** — cycle counts, full counts and variance reconciliation
- **Alerts** — low stock, reorder point, dead stock and expiry

### Sales and finance
- **Quotations** — quote builder with a customer review portal
- **Sales orders and invoices** — order-to-invoice flow with branded PDFs
- **GST documents** — CGST/SGST/IGST split, HSN codes, configurable number series, e-way bill records
- **Receipts, returns and credit notes**
- **Accounting (in progress)** — chart of accounts, fiscal years and periods, and an append-only general ledger

### Reporting
- **Dashboard KPIs** — revenue, stock value, pending orders, top movers
- **Stock reports** — movement history, valuation, dead-stock analysis
- **Profitability** — margin by product and category
- **Excel and CSV export**

### Platform
- **Multi-tenant isolation** — PostgreSQL row-level security plus service-level checks
- **Role-based access** — Owner, Admin, Manager, Staff, Warehouse and Viewer roles with granular permissions
- **Tenant configuration** — custom fields, workflow and approval policies, per-tenant module and feature gating, and declarative industry extensions
- **MFA (TOTP)** with backup codes
- **Encryption at rest** — AES-256-GCM for stored secrets such as SMTP passwords and MFA keys
- **Audit log** — who did what, and when
- **Backups** — per-company backups plus PostgreSQL backup and restore tooling
- **Platform admin console** — a separate app for operating tenants and plans

### Clients and integrations
- **Web app** — React single-page app
- **Mobile app** — Expo / React Native for barcode scanning, stock counts, goods receipts and issues, and approvals
- **Desktop app** — Tauri wrapper around the web app
- **WhatsApp assistant** — look up stock and products from WhatsApp
- **Storefront order import** — Shopify and WooCommerce
- **Razorpay billing** — subscriptions, plan changes and renewal reminders
- **Email** — each organisation can send from its own verified SMTP sender

---

## Tech stack

| Layer | Technology |
| :--- | :--- |
| API | [NestJS](https://nestjs.com) 12 · TypeScript · [Prisma](https://www.prisma.io) 7 |
| Database | PostgreSQL 15+ with row-level security and stock triggers |
| Cache and jobs | Redis 7 · [BullMQ](https://docs.bullmq.io) |
| Web | React 19 · Vite · Tailwind CSS 4 · TanStack Query |
| Admin console | React · Vite · Tailwind CSS 4 |
| Mobile | Expo 54 · React Native 0.81 · Expo Router |
| Desktop | Tauri 2 |
| Documents | Puppeteer (HTML to PDF) |
| Payments | Razorpay |
| Testing | Jest · Vitest · Playwright |

---

## Architecture

```
                    ┌──────────────────┐
                    │   Web (React)    │
                    └────────┬─────────┘
                             │
┌──────────────┐    ┌────────▼─────────┐    ┌─────────────────────────────────┐
│ Mobile (Expo)├────►  REST API /api/v1 ├────►  PostgreSQL                     │
└──────────────┘    │   (NestJS)       │    │  · Row-level security           │
                    └───┬──┬──┬──┬─────┘    │  · Stock triggers               │
┌──────────────┐        │  │  │  │          │  · Concurrency-safe sequences   │
│  WhatsApp    ├────────┘  │  │  │          └─────────────────────────────────┘
└──────────────┘           │  │  │
                    ┌──────▼──┘  │
                    │ Redis +    │
                    │ BullMQ     │   ┌──────────────────────┐
                    └────────────┘   │ External services    │
                                     │ · SMTP (email)       │
                                     │ · Razorpay (billing) │
                                     │ · Google Drive       │
                                     │ · Push notifications │
                                     │ · Puppeteer (PDFs)   │
                                     └──────────────────────┘
```

**Design decisions**
- Stock movements and balances commit atomically, and the database rejects negative stock.
- Document numbers come from per-organisation, concurrency-safe sequences.
- Organisations are isolated by row-level security, with service-level checks as a second layer.
- Background work (reminders, renewals, exports) runs on BullMQ.

---

## Repository layout

```
.
├── apps/
│   ├── api/            NestJS API: modules, Prisma schema, migrations, e2e tests
│   ├── web/            React app: pages, components, hooks, Playwright e2e
│   ├── admin/          Platform admin console
│   ├── mobile/         Expo warehouse app
│   └── desktop/        Tauri desktop shell
├── packages/
│   └── shared-types/   Types shared between the API and clients
├── deploy/             PM2, nginx, PostgreSQL backup scripts, systemd timers
├── docker/             docker-compose (Postgres + Redis), API Dockerfile
├── docs/               Deployment, runbooks, architecture notes, testing guides
├── scripts/            Setup, deploy, health checks, local CI
└── .github/            CI workflows, Dependabot, issue and PR templates
```

---

## Getting started

### Prerequisites

- **Node.js 26 LTS** (what CI, Docker and Netlify use; 22.19+ still runs the app) and npm 11+
- **Docker**, for local PostgreSQL and Redis. Alternatively, bring your own PostgreSQL 15+ and Redis 7.

### Quick start

```bash
# 1. Clone and install
git clone https://github.com/Tharun-code-08/Softdigit-IMS.git
cd Softdigit-IMS
npm install

# 2. Start PostgreSQL and Redis
npm run docker:deps

# 3. Create apps/api/.env with freshly generated secrets
npm run setup:credentials

# 4. Create the schema and seed demo data
cd apps/api
npx prisma migrate deploy
npm run db:seed
cd ../..

# 5. Run the API, web app and admin console
npm run dev
```

| Service | URL |
| :--- | :--- |
| Web app | http://127.0.0.1:5200 |
| Admin console | http://127.0.0.1:5300 |
| API | http://localhost:3000/api/v1 |
| API docs (Swagger) | http://localhost:3000/api/docs |

In a non-production environment, `npm run db:seed` creates an owner account,
`admin@retailims.com` with the password `Admin@123`. **These are development defaults.**
Set `SEED_ADMIN_EMAIL` and `SEED_ADMIN_PASSWORD` to choose your own. Seeding with
`NODE_ENV=production` refuses to run without `SEED_ADMIN_PASSWORD`.

**Demo data.** With the API running, `npm run db:seed:demo --workspace=api` adds three plants,
twelve products (including `OIL-01`, `SUGAR-1`, `CLN-01` and `TEA-001`), suppliers, customers,
purchase orders, goods receipts and issues, a stock transfer, counter sales, a credit invoice
with a payment, returns, and manager and staff users. Every record is created through the API,
so stock moves through the same ledger and validation as the app. It is additive: records that
already exist are skipped and nothing is changed or deleted. Set `API_URL` when the API is not
on port 3000. Three plants need a plan that allows them (`CI=true npm run db:seed` puts the
local company on PRO), and the owner must have finished two-step setup (or run the API with
`MFA_REQUIRED_ROLES=` empty, as the e2e suite does, for local testing only).

**A second checkout side by side.** `WEB_PORT` and `API_DEV_TARGET` move the web dev server and
its API proxy, for example `WEB_PORT=5173 API_DEV_TARGET=http://127.0.0.1:3100 npx vite` with
the API started as `PORT=3100`. The port must be listed in the API's `WEB_ORIGIN`.

> **Windows:** `npm run setup:new-machine` runs a PowerShell script that automates steps 2–4.

### Mobile and desktop

```bash
npm run dev:mobile    # Expo dev server
npm run dev:desktop   # Tauri dev shell (needs the Rust toolchain)
```

---

## Configuration

The API reads `apps/api/.env`, which is never committed. `npm run setup:credentials`
creates it from [`apps/api/.env.example`](apps/api/.env.example), generating the session
secrets. The main variable groups:

| Variables | Purpose |
| :--- | :--- |
| `DATABASE_URL`, `REDIS_HOST`, `REDIS_PORT` | Database and cache |
| `JWT_SECRET`, `REFRESH_SECRET`, `COOKIE_SECRET` | Session signing |
| `SUPPLIER_PORTAL_SECRET` | Signs supplier portal links |
| `SMTP_CREDENTIALS_KEY`, `SECRET_VAULT_ACTIVE_KEY`, `BACKUP_ENCRYPTION_ACTIVE_KEY` | Encryption keys for stored secrets and backups |
| `SMTP_*`, `MAIL_FROM` | Platform email |
| `RAZORPAY_KEY_ID`, `RAZORPAY_KEY_SECRET`, `RAZORPAY_WEBHOOK_SECRET` | Payments (optional) |
| `GOOGLE_CLIENT_ID`, `GOOGLE_CLIENT_SECRET` | Google sign-up and Drive backups (optional) |
| `WEB_ORIGIN` | Browser origins allowed to call the API (CORS) |
| `PUBLIC_WEB_URL` | The web app's https address: every link in an email starts with it (production refuses to start without it) |

Integrations you don't configure stay disabled. Every variable is documented in
`apps/api/.env.example`.

---

## Everyday commands

| Command | Description |
| :--- | :--- |
| `npm run dev` | API, web app and admin console in watch mode |
| `npm run build` | Build the API, web app, admin console and shared types |
| `npm run lint` | ESLint across the monorepo |
| `npm test` | Unit tests for the API, web, admin and mobile apps |
| `npm run test:workflows` | API business-workflow end-to-end tests |
| `npm run test:playwright` | Web end-to-end tests (Playwright) |
| `npm run check:bundle-budget` | Check the web bundle against its size budget |
| `npm run ci:local` | Run the CI checks locally (see below) |

---

## Testing

The workflows in [`.github/workflows`](.github/workflows) define the checks a change must
pass: lint, type checks, builds, the bundle budget, unit tests, the business-workflow
suites against fresh PostgreSQL and Redis, Playwright, CodeQL and ShellCheck.

`npm run ci:local` runs the same steps on your machine and prints a pass/fail table. It
needs PostgreSQL and Redis running, plus two connection strings: `DATABASE_URL` for the
non-superuser app role, so row-level security is enforced, and `ADMIN_DATABASE_URL` for a
role that can migrate and seed. CodeQL is not covered. See the header of
[`scripts/ci-local.sh`](scripts/ci-local.sh) for details.

```bash
DATABASE_URL=postgresql://retail_app:retail_app@localhost:5432/retail_ims \
ADMIN_DATABASE_URL=postgresql://retail:retail@localhost:5432/retail_ims \
npm run ci:local
```

---

## Security

- **Multi-tenant isolation** — PostgreSQL row-level security plus service-level checks
- **Encryption at rest** — AES-256-GCM with HKDF-derived keys for stored secrets
- **Signed portal links** — HMAC-SHA256 tokens with timing-safe verification
- **Rate limiting** on public endpoints
- **Helmet** — HTTP security headers
- **MFA** — TOTP with backup codes
- **CodeQL** static analysis, Dependabot updates, and secret scanning with push protection
- **No secrets in code** — credentials come from environment variables

Please report vulnerabilities privately, as described in [SECURITY.md](SECURITY.md), and
not in a public issue.

---

## Deployment

The repository includes everything for a self-managed deployment on a Linux server: PM2
and nginx configuration, a deploy script with health checks and automatic rollback,
migration tooling, and PostgreSQL backup and restore scripts.

- [Deployment guide](docs/DEPLOYMENT.md)
- [Production runbook](docs/RUNBOOK.md)
- [Backup and recovery](docs/postgres-backup-recovery.md)
- [All documentation](docs/README.md)

---

## Contributing

Contributions are welcome. `deploy` is the only long-lived branch and is always
deployable. Work on a short-lived branch (`feat/`, `fix/`, `chore/`, `docs/`) cut from it,
open a pull request, and expect a squash merge once the checks pass. See
[CONTRIBUTING.md](CONTRIBUTING.md) and the [Code of Conduct](CODE_OF_CONDUCT.md).

Release notes are in the [changelog](CHANGELOG.md).

---

## License

Copyright &copy; 2026 Tharun-code-08 and contributors.

Licensed under the [GNU Affero General Public License v3.0](LICENSE) (`AGPL-3.0-only`).
You may use, study, modify and share the code. If you distribute it, or host a modified
version as a service, you must make your source available under the same license.
