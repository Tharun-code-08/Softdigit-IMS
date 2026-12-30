# Apps: how the product is split and how a page finds its place

The product is one web app split into seven **apps**: **Inventory**, **CRM**, **Accounting**, **HRMS**,
**Compliance**, **Reports** and **Admin**. The **app launcher** (the grid button in the header) moves between them, opening each app's home page.
The page you are on decides the **active app**, which marks the launcher's current tile, picks the **section tabs**
under the header (`ModuleNavigation`), the sidebar and the breadcrumbs. In Inventory the left sidebar is one fixed
list (Home, Products, Stock, Buying, Selling, People, More tools; `sidebarItems` in `lib/simple-navigation.ts`); in
the other apps it lists the app's sections (`AppSidebarNav`). "More tools" lists every page the person can open, by
app. This note explains where the split is defined, how a page decides whether to show, and what to touch when
adding a page or a module. Which app owns which database table is in [table-ownership.md](table-ownership.md).

## The pieces

| Piece | Where | What it decides |
|---|---|---|
| Module registry | `apps/api/src/common/config/module-registry.ts` | Every module key, its **app** (`app`, plus `alsoInApps`), its defaults (`defaultEnabled`, `alwaysEnabled`), plan gate (`planGate`) and the permission it needs (`requiredPermission`). `APPS` lists the apps; `APP_ACCESS` says who may open an app at all (Admin: any of `ADMIN_APP_PERMISSIONS`). |
| `/me/config` | `apps/api/src/modules/me-config` | For the signed-in person: each module's `usable` flag and why it is blocked (`blockedBy`: `config`, `plan`, `role`, `permission`), the apps they can open, extension screens, regional settings. ETag-revalidated. |
| App manifest | `apps/web/src/lib/apps/manifest.ts` (`APP_MANIFEST`, `SHARED_PATHS`) | Every page link: its app, section, label and hint, `path`, the `module` whose usable flag shows it, further modules it needs (`alsoNeeds`), and any extra `permission` / `anyPermission` / org-admin rule. |
| Resolver | `apps/web/src/lib/apps/resolve.ts` | `linkState` (show, locked behind a plan, or hidden), `visibleApps`, `appForPath`, `homeAppFor`. |
| Module routes | `apps/web/src/lib/module-routes.ts` | `MODULE_BY_SEGMENT`: the module a URL's first segment belongs to (route gating). `MODULE_APP` / `MODULE_ALSO_IN`: a hand mirror of the registry's `app` / `alsoInApps`. |
| Shell | `apps/web/src/components/AppLayout.tsx`, `ApplicationLauncher.tsx`, `ModuleNavigation.tsx`, `Sidebar.tsx` | Header and launcher, the active app's section tabs (`ModuleNavigation`, from the resolver and `use-active-app.ts`), the sidebar (`Sidebar`: the fixed Inventory list from `lib/simple-navigation.ts`, or `AppSidebarNav` for another app), and keeping `/me/config` in step (`useMeConfigSync`). |
| Route gates | `apps/web/src/routes/AppRoutes.tsx` (`Protected`, `PermissionOnly`), `apps/web/src/components/FeatureGate.tsx` | A module switched off in the published config is unreachable by URL too ("not enabled"); an ended trial shows the subscribe prompt; admin pages need their own permission. |
| Moved pages | `apps/web/src/routes/moved-pages.tsx` | Old addresses of pages that moved (`MOVED_TO_COMPLIANCE`). Each redirects to the new address and keeps the query string and the hash. `/crm`, once the customer groups page, leads to the leads or to `/customer-groups` (`OldCrmAddress`). |

## How a link shows

`linkState(link, user, config)`:

1. Platform-admin, org-admin, `anyPermission` and `permission` rules on the link apply first, always.
2. With a `/me/config`: the link's `module` decides. If it is usable, the link shows. If it is blocked by the plan,
   the link shows **locked** (an upgrade prompt). Anything else hides it.
3. A link that names further modules in `alsoNeeds` (the TDS pages need `accounting` as well as `compliance`)
   hides when one of them is switched off, and shows locked when the plan leaves one out. Only the company's
   switch and the plan count for these, as on the page's API routes.
4. Without a config (first paint, an older API): the CRM, which is off until a company switches it on, stays hidden
   (`OFF_UNTIL_SWITCHED_ON` in `resolve.ts`), and everything else shows on its own permission.

An app appears in the launcher when the person may open it (`APP_ACCESS`) and at least one of its links shows.
An `overview` link (Compliance home) never makes an app appear on its own. Sections marked `when: 'books'` show
once the company's books are set up.

## Compliance: its own switch, permissions and addresses

GST and TDS were part of Accounting until the module partition of December 2026. They are now the `compliance`
module, which works without the books.

- **Switch:** `compliance` ("GST & TDS" in Setup → Configuration) is on by default and has no plan gate of its own;
  the plan features on single routes (GSTR-2B, bills of entry, e-invoicing) stay as they were. E-way bills keeps
  its own switch, `eway-bills`, so the Compliance app leaves the launcher only when both are off.
- **Switching it off hides pages and API routes only.** Documents still work out HSN rates, LUT, e-invoice requests
  and TDS deduction. That is why the helpers documents call live in `apps/api/src/common/tax`, not in the module.
- **TDS needs the books.** Its controllers say `@RequiresModule('compliance', 'accounting')`, its links say
  `alsoNeeds: ['accounting']`, and its routes pass `needsBooks` to `CompliancePage`.
- **Permissions:** `compliance:read`, `compliance:report` and `compliance:write`. Holding `accounting:read`,
  `accounting:report` or `accounting:tax` still counts as holding its Compliance twin (`COMPLIANCE_TWIN_OF` in
  `apps/api/src/common/auth/permission-catalog.ts`), because an installed desktop app or an old tab saves a role's
  whole permission list from its own fixed list. Remove the twins once every client in use saves the new names.
- **Addresses:** `/compliance/gst/...` and `/compliance/tds/...`. The old `/accounting/gst/...` and
  `/accounting/tds/...` addresses redirect (`MOVED_TO_COMPLIANCE`).
- **API paths did not move** (`/accounting/tax`, `/accounting/gst-reports`, `/accounting/tds`, ...): installed
  desktop apps and API keys call them.
- **Code:** `apps/api/src/modules/compliance` (`gst`, `gsp`, `imports`, `tds`) and, on the web,
  `apps/web/src/pages/compliance` and `apps/web/src/hooks/compliance`.

## CRM: leads

- **Switch:** `crm` ("Leads"), off by default and without a plan gate. Its pages are `/crm/...`, each a sidebar entry
  of its own (one section with one link); `/crm/import` belongs to the Leads page.
- **Customer groups are not part of it.** That page (module `crm-groups`) is an Inventory page at `/customer-groups`.
  Its API paths stay under `/crm`, beside the ones of the leads.
- **Code:** `apps/api/src/modules/crm`; on the web `apps/web/src/pages/crm` and `apps/web/src/features/crm`. Its query
  keys start with `crm-leads`, because `crm` is the customer groups' key.

## One app per page

Every page sits in exactly one app: customers and suppliers in Inventory; customer bills, payments, credit notes,
store closing, supplier bills and supplier payments in Accounting; e-way bills in Compliance. Another app may link
to a page, and the page still opens in its own app.

- `alsoInApps` is left for one case: account statements, a `reports` page under Accounting. Mirror it in
  `MODULE_ALSO_IN`.
- `SHARED_PATHS` lists the pages that belong to no app (approvals, notifications, help, tools, profile). On such a
  page the active app stays the one you came from (`use-active-app.ts`, per tab in sessionStorage).
- A page gated by a module of another app, the module its API requires (POS, statements), is listed in
  `CROSS_APP_PAGES` in `resolve.test.ts`.

## The Reports catalogue

The Reports home lists every report of the workspace, by area. Its own reports are tabs of `/reports`
(`REPORT_GROUPS` in `components/reports/report-catalog.ts`). A report that lives in Accounting or Compliance is
listed under `pages`: the entry names a manifest link, and its card shows by the same rules as that link
(`reportPageCards`), so plan locks, permissions and switches are not written twice. One report keeps one page and
one address.

## Route gating

- `Protected` resolves the page's module from the URL's first segment (`moduleKeyForPath`), unless the route
  passes `module` explicitly. `module={null}` is for a page that gates itself; `/aging` does this, choosing between
  the books' aging and the documents-based aging. `FeatureGate` then refuses a module whose `blockedBy` is
  `config`. It checks the stored `/me/config` once per page load before refusing, because the shell that refreshes
  it never mounts while the gate refuses.
- `AccountingPage` (in `AppRoutes.tsx`) adds the accounting trial gate and the shell for `/accounting/*` pages.
- `CompliancePage` does the same for the GST and TDS pages, with the same plan tiers, but names the `compliance`
  module itself: `/compliance` is not one module's page (the home page also opens for e-way bills alone), so the
  segment is not in `MODULE_BY_SEGMENT`.
- `PermissionOnly` guards admin pages that share the always-on `settings` module.
- The API enforces all of this again (`@RequiresModule`, `@RequirePermission`, the plan and subscription guards);
  the web gates only decide what to show.

## Adding a page

1. **Route:** a lazy page in `AppRoutes.tsx`, inside `Protected` (`AccountingPage` for `/accounting/*`,
   `CompliancePage` for `/compliance/gst/*` and `/compliance/tds/*`).
2. **Link:** an entry in the right app and section of `manifest.ts`, with `module` set to the module the page's
   API requires, `alsoNeeds` when the API requires more than one, and a `permission` when the page needs more
   than the module.
3. **Title and breadcrumb:** `lib/page-titles.ts` and `lib/breadcrumbs.ts`. Preloading on hover: `lib/route-preload.ts`.
4. If the URL's first segment is new, map it in `MODULE_BY_SEGMENT`.
5. Moving a page? Add its old address to a table in `moved-pages.tsx`, so bookmarks and emailed links keep working.
6. Tests: `src/lib/apps/resolve.test.ts` checks unique link ids, known modules, and each link being in its module's
   app (or `alsoInApps`, or `CROSS_APP_PAGES`).

## Adding a module

1. **Registry:** the key in `MODULE_KEYS` and its `defineModule` entry, with `app`, defaults, `planGate`,
   `requiredPermission` and `dependsOn`.
2. **Web mirror:** `MODULE_APP` (and `MODULE_ALSO_IN`) in `module-routes.ts`. The API's `module-registry.spec.ts`
   reads that file and fails when they differ. It also checks that sidebar icons exist in `config/iconMap.ts`.
3. **Specs:** the registry size in `module-registry.service.spec.ts`, and the notes count of the oldest snapshot
   fixture in `config-compatibility.spec.ts` (a missing key reads as its default).
4. **Controller:** `@RequiresModule('<key>')` (or an `EXEMPT` reason in `requires-module.route-table.spec.ts`) and
   `@RequirePermission` on every handler. A route that needs a second module switched on names it after the first:
   `@RequiresModule('<key>', '<other>')`. The first key alone decides the route's plan feature and custom fields.
5. **Tables:** a module that adds tables or writes them names their owner and its own folder's app in
   `common/architecture/table-ownership.ts` (see [table-ownership.md](table-ownership.md)).
6. Off by default? Switching it on is a draft in Setup → Configuration that takes effect on publish.

## History

- The static sidebar the apps replaced (`apps/web/src/lib/sidebar-navigation.ts`) was removed in S18. The default
  sidebar the registry derives is pinned by `apps/api/src/common/config/default-sidebar.fixture.json`. The
  empty-config surface e2e still compares `/me/config` with the pre-project sidebar
  (`apps/api/test/fixtures/empty-config-baseline-sidebar.json`).
- The apps plan and its slices (S0–S18) are tracked in the project's ERPNext-parity plan file. Reports became the
  fifth app after it.
- The module partition of December 2026 gave Compliance its own switch, permissions, addresses and code folders,
  put every page in one app, made Reports the catalogue of every report, and added the table-ownership test.
- The browser test `apps/web/e2e/app-launcher.spec.ts` opens the launcher, moves between apps, and checks that a
  page opened directly lands in its app, with its section tabs.
