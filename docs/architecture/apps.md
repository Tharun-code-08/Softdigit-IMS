# Apps: how the product is split and how a page finds its place

The product is one web app split into four **apps**: **Inventory**, **Accounting**, **Compliance** and **Admin**.
The **app launcher** (the grid button in the header) moves between them, opening each app's home page. The page you
are on decides the **active app**, which marks the launcher's current tile, picks the **section tabs** under the
header (`ModuleNavigation`) and the breadcrumbs. The left sidebar is one fixed list for everyone (Home, Products,
Stock, Buying, Selling, People, Reports, More tools; `sidebarItems` in `lib/simple-navigation.ts`), and "More tools"
lists every page the person can open, by app. This note explains where the split is defined, how a page decides
whether to show, and what to touch when adding a page or a module.

## The pieces

| Piece | Where | What it decides |
|---|---|---|
| Module registry | `apps/api/src/common/config/module-registry.ts` | Every module key, its **app** (`app`, plus `alsoInApps`), its defaults (`defaultEnabled`, `alwaysEnabled`), plan gate (`planGate`) and the permission it needs (`requiredPermission`). `APPS` lists the four apps; `APP_ACCESS` says who may open an app at all (Admin: any of `ADMIN_APP_PERMISSIONS`). |
| `/me/config` | `apps/api/src/modules/me-config` | For the signed-in person: each module's `usable` flag and why it is blocked (`blockedBy`: `config`, `plan`, `role`, `permission`), the apps they can open, extension screens, regional settings. ETag-revalidated. |
| App manifest | `apps/web/src/lib/apps/manifest.ts` (`APP_MANIFEST`, `SHARED_PATHS`) | Every page link: its app, section, label and hint, `path`, the `module` whose usable flag shows it, and any extra `permission` / `anyPermission` / org-admin rule. |
| Resolver | `apps/web/src/lib/apps/resolve.ts` | `linkState` (show, locked behind a plan, or hidden), `visibleApps`, `appForPath`, `homeAppFor`. |
| Module routes | `apps/web/src/lib/module-routes.ts` | `MODULE_BY_SEGMENT`: the module a URL's first segment belongs to (route gating). `MODULE_APP` / `MODULE_ALSO_IN`: a hand mirror of the registry's `app` / `alsoInApps`. |
| Shell | `apps/web/src/components/AppLayout.tsx`, `ApplicationLauncher.tsx`, `ModuleNavigation.tsx`, `Sidebar.tsx` | Header and launcher, the active app's section tabs (`ModuleNavigation`, from the resolver and `use-active-app.ts`), the fixed sidebar (`Sidebar`, from `lib/simple-navigation.ts`), and keeping `/me/config` in step (`useMeConfigSync`). |
| Route gates | `apps/web/src/routes/AppRoutes.tsx` (`Protected`, `PermissionOnly`), `apps/web/src/components/FeatureGate.tsx` | A module switched off in the published config is unreachable by URL too ("not enabled"); an ended trial shows the subscribe prompt; admin pages need their own permission. |

## How a link shows

`linkState(link, user, config)`:

1. Platform-admin, org-admin, `anyPermission` and `permission` rules on the link apply first, always.
2. With a `/me/config`: the link's `module` decides. If it is usable, the link shows. If it is blocked by the plan,
   the link shows **locked** (an upgrade prompt). Anything else hides it.
3. Without a config (first paint, an older API): modules that are off by default (`accounting`) stay hidden, and
   everything else shows on its own permission.

An app appears in the launcher when the person may open it (`APP_ACCESS`) and at least one of its links shows.
An `overview` link (Compliance home) never makes an app appear on its own. Sections marked `when: 'books'` show
once the company's books are set up.

## Pages in more than one app

- A module can show pages in other apps through `alsoInApps` (customers and suppliers also appear in Accounting;
  accounting's GST pages appear in Compliance). Mirror it in `MODULE_ALSO_IN`.
- `SHARED_PATHS` lists pages that belong to several apps or to all of them (approvals, notifications, help, tools,
  profile). On such a page the active app stays the one you came from (`use-active-app.ts`, per tab in
  sessionStorage).
- A page whose link lives in an app other than its module's (POS, store closing, statements) is listed in
  `CROSS_APP_PAGES` in `resolve.test.ts`.

## Route gating

- `Protected` resolves the page's module from the URL's first segment (`moduleKeyForPath`), unless the route
  passes `module` explicitly. `module={null}` is for a page that gates itself; `/aging` does this, choosing between
  the books' aging and the documents-based aging. `FeatureGate` then refuses a module whose `blockedBy` is
  `config`. It checks the stored `/me/config` once per page load before refusing, because the shell that refreshes
  it never mounts while the gate refuses.
- `AccountingPage` (in `AppRoutes.tsx`) adds the accounting trial gate and the shell for `/accounting/*` pages.
- `PermissionOnly` guards admin pages that share the always-on `settings` module.
- The API enforces all of this again (`@RequiresModule`, `@RequirePermission`, the plan and subscription guards);
  the web gates only decide what to show.

## Adding a page

1. **Route:** a lazy page in `AppRoutes.tsx`, inside `Protected` (and `AccountingPage` for `/accounting/*`).
2. **Link:** an entry in the right app and section of `manifest.ts`, with `module` set to the module the page's
   API requires, and a `permission` when the page needs more than the module.
3. **Title and breadcrumb:** `lib/page-titles.ts` and `lib/breadcrumbs.ts`. Preloading on hover: `lib/route-preload.ts`.
4. If the URL's first segment is new, map it in `MODULE_BY_SEGMENT`.
5. Tests: `src/lib/apps/resolve.test.ts` checks unique link ids, known modules, and each link being in its module's
   app (or `alsoInApps`, or `CROSS_APP_PAGES`).

## Adding a module

1. **Registry:** the key in `MODULE_KEYS` and its `defineModule` entry, with `app`, defaults, `planGate`,
   `requiredPermission` and `dependsOn`.
2. **Web mirror:** `MODULE_APP` (and `MODULE_ALSO_IN`) in `module-routes.ts`. The API's `module-registry.spec.ts`
   reads that file and fails when they differ. It also checks that sidebar icons exist in `config/iconMap.ts`.
3. **Specs:** the registry size in `module-registry.service.spec.ts`, and the notes count of the oldest snapshot
   fixture in `config-compatibility.spec.ts` (a missing key reads as its default).
4. **Controller:** `@RequiresModule('<key>')` (or an `EXEMPT` reason in `requires-module.route-table.spec.ts`) and
   `@RequirePermission` on every handler.
5. Off by default? Switching it on is a draft in Setup → Configuration that takes effect on publish.

## History

- The static sidebar the apps replaced (`apps/web/src/lib/sidebar-navigation.ts`) was removed in S18. The default
  sidebar the registry derives is pinned by `apps/api/src/common/config/default-sidebar.fixture.json`. The
  empty-config surface e2e still compares `/me/config` with the pre-project sidebar
  (`apps/api/test/fixtures/empty-config-baseline-sidebar.json`).
- The four-app plan and its slices (S0–S18) are tracked in the project's ERPNext-parity plan file.
- The browser test `apps/web/e2e/app-launcher.spec.ts` opens the launcher, moves between apps, and checks that a
  page opened directly lands in its app, with its section tabs.
