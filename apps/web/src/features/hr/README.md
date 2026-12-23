# HR module

The HR website from the Figma design, as a module of the web app. It covers the dashboard, employees,
attendance, shifts and roster, leave and permission, approvals, payroll and settings.

**It runs on sample data.** It is not connected to the API yet, so `AppRoutes` registers `/hr/*` only in
development and a production build leaves the module out. `/employees` and `/payroll` are unchanged.

## See it

Run `npm run dev` in `apps/web` and open `/hr`. No sign-in and no API are needed. What you save stays
until the page is reloaded.

Add `?sample=` to an HR address to start from another situation:

| Sample | What it shows |
|---|---|
| `parts-off` | Attendance and leave are not turned on yet |
| `no-employees` | An empty employee master |
| `no-requests` | Nothing waiting for approval |
| `month-locked` | November is locked |
| `no-runs` | No payroll run yet |
| `payroll-built`, `payroll-review`, `payroll-approved`, `payroll-paid` | The December run at each step |
| `payroll-no-approval` | Someone who can see a run but not approve it |

## Pages

Dialogs, drawers and filters are kept in the address too, so a link can open them and Back closes them.

| Address | Screens |
|---|---|
| `/hr` | Dashboard |
| `/hr/employees` | List and search. `?open=EMP-00011` a person, `?invite=EMP-00012` the app invitation |
| `/hr/employees/new` | New employee. `?edit=EMP-00011` edits one |
| `/hr/attendance` | Daily report. `?show=flagged`, `?open=EMP-00004` one day, `?hand=EMP-00012` enter by hand |
| `/hr/attendance/month` | Month grid. `?month=2026-11&lock=yes` locks a month |
| `/hr/attendance/selfies` | Selfie check |
| `/hr/roster` | Week. `?assign=yes` assigns shifts |
| `/hr/roster/shifts`, `/holidays`, `/shops` | Shifts, holidays and shop rules. `?edit=new` or an id |
| `/hr/leave` | Leave requests |
| `/hr/leave/calendar`, `/types`, `/permission` | Leave calendar, leave types and the permission limit |
| `/hr/approvals` | Approve or reject |
| `/hr/payroll` | Runs. `?start=2026-12` starts one |
| `/hr/payroll/runs/2026-12` | One run: build, review, approve, pay. `?ask=line`, `again`, `approve`, `pay` |
| `/hr/payroll/structures`, `/components` | Pay structures and components |
| `/hr/settings`, `/hr/settings/roles` | HR parts and roles |

## Files

- `HrApp.tsx` has the routes; `HrLayout.tsx` the sidebar and top bar.
- `pages/` has one file for each page.
- `ui/` has the design's parts: buttons, fields, tables, dialogs, badges, icons.
- `theme.css` has the design's colours, type and radii as Tailwind tokens (`bg-hr-accent`, `hr-title-1`).
- `api/hr-api.ts` is the only door to the server; `api/hooks.ts` wraps it in TanStack Query.
- `api/sample-server.ts` and `data/sample.ts` are the stand-in for the server.

## Connect the real API

| Part | On the server today |
|---|---|
| Employees, departments | `/employees` |
| App access and invitations | `/staff-logins` |
| Pay components, structures, runs, payslips | `/payroll` |
| Shops | `/shops`, without the check-in rules |
| Attendance, shifts, roster, holidays, leave, permission, approvals, HR parts | Nothing yet |

The payroll server does more than the design shows. These need a design decision before payroll is connected:

- A run in review, or approved and unpaid, can go back to draft with a reason. The design has no such step, and
  its approval dialog says there is no step back.
- Lines are added and removed in draft only. The design also adds them in review.
- People left out of a run have to be confirmed by name before it goes to review.
- A payment has a date as well as a reference.

Steps:

1. Replace the function bodies in `api/hr-api.ts` with calls through `@/api/client`. Throw `HrError` with a
   `field` when the server refuses one field, and the form marks it. The pages and hooks stay as they are.
2. The server has to enforce the rules that `api/sample-server.test.ts` checks: locked months, one run a
   month, approval rights, one decision for each request. The sample only imitates them.
3. In `HrLayout.tsx` remove `useSampleParam`, then delete `api/sample-server.ts` (move `HrError` out first)
   and `data/sample.ts`.
4. In `AppRoutes.tsx` register the route always, inside `<Protected>`, and add HR to the app registry with its
   permissions.

## Good to know

- Built for desktop widths, 1180 px and up, in the light theme, as designed.
- The design uses Inter. The module asks for it and falls back to the site's font; no font files are added.
- Paying a run records a reference. It does not move money.
