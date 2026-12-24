# HR module

The HR website from the Figma design, as a module of the web app at `/hr`.

| Part | State |
|---|---|
| Employees, app logins, change history, payroll | **Connected** to the API. Part of every build |
| Roster, shifts, holidays, shops and check-in rules, and how each person checks in | **Connected** to the API. Part of every build, for companies with attendance switched on |
| Dashboard, attendance, leave and permission, approvals, settings | **Made-up data**, because the server has nothing for them yet. Development only: a production build leaves them out |

## See it

- Connected pages: run the API and the web app (`npm run dev`), then sign in.
- Made-up pages: run `npm run dev` in `apps/web` and open `/hr`. No sign-in and no API are needed. What you save stays
  until the page is reloaded. `?sample=` starts from another situation: `parts-off`, `no-employees`, `no-requests`,
  `month-locked`.

- The tabs "Job history" and "Documents" of an employee: `/hr/employee-tabs`, with `?tab=Documents`. The page of one
  employee is connected already, so they wait on an address of their own. See "The two tabs that wait".

## Connected pages

Search, filters and tabs are kept in the address, so a link can open them and Back leads to the same list.

| Address | Page | Needs |
|---|---|---|
| `/hr/employees` | List, search, export, inviting to the phone app | the employees module |
| `/hr/employees/new`, `/hr/employees/:id/edit` | The employee form | `employee:write` |
| `/hr/employees/:id` | One employee. `?tab=bank`, `login` or `history`. The tab `login` also has the card "How this person checks in" | the employees module; each tab its own right. The card: `employee:read`, changes `employee:write`, and the switch |
| `/hr/history` | Every change in HR | `employee:write` |
| `/hr/payroll` | Runs | `payroll:read` |
| `/hr/payroll/runs/2026-12` | One run: build, review, approve, send back, pay | `payroll:read`, changes `payroll:manage` |
| `/hr/payroll/structures?employee=` | What one person is paid | the same |
| `/hr/payroll/components` | Earnings and deductions | the same |
| `/hr/roster?week=2026-12-21&shop=none` | Who works which shift in one week, usual shifts and single days. `shop` is the id of a shop, or `none` for people without one; without it all shops show. `?assign=yes` opens the window to assign shifts | `employee:read`, changes `employee:write`, and the switch |
| `/hr/roster/shifts` | Shifts, and new times from a day on. `?archived=yes` shows the archived ones too | the same |
| `/hr/roster/holidays?year=2026` | Holidays of last year, this year or next year | the same |
| `/hr/roster/shops` | Where each shop is, its check-in rules and its first day of attendance | the same |

The switch is the `hr-attendance` feature flag, off by default. The pages ask `GET /hr-setup/available`. While it is off,
"Shifts and roster" is not in the menu, the four addresses say so, and the card "How this person checks in" does not
show. That is the same in development: these pages need a sign-in and the API there too.

"Use my location" on a shop works only when the site's `Permissions-Policy` header has `geolocation=(self)`. While the
header forbids it, the button is not shown.

App logins show only for companies with the `hr-app-logins` feature flag. A login that is already open, and the phones it
is used on, still show on the employee's page without it. A new phone waits until the Owner approves it. While attendance
is switched on, the tab "Login and phones" always shows, if only with the card "How this person checks in".

## Files

- `HrApp.tsx` has the connected routes with their rights; `SampleApp.tsx` the made-up ones.
- `HrLayout.tsx` is the frame: sidebar, top bar, and the menu of narrow windows. Add a page to `NAV` there.
- `employees/`, `history/`, `payroll/` and `roster/` are the connected pages. They use the site's hooks, such as
  `@/hooks/use-employees`, `@/hooks/use-payroll`, `@/hooks/use-hr-setup`, `@/hooks/use-roster` and
  `@/hooks/use-check-in-rules`.
- `employees/CheckInCard.tsx` shows how one person checks in. A person under 18 always has "HR marks the days": the server
  decides that, and the card only says why there is no button.
- `roster/shift-times.ts` works out the hours and the warnings of a shift while typing, by the same rule as the server's
  `modules/hr-setup/shift-times.ts`. Change both together.
- `roster/roster-hints.ts` works out the hints for a week: no day off, and more than 48 hours of work. Only the browser has
  them, and they never stop a save.
- `ui/` has the design's parts: buttons, fields, tables, dialogs, badges, icons.
- `theme.css` has the colours and corners as Tailwind tokens (`bg-hr-accent`). `hr.css` has the text styles
  (`hr-title-1`) and loads only with the HR pages: the site's main stylesheet has a size limit.
- `pages/`, `api/` and `data/` belong to the made-up pages (`data/dates.ts` is shared).

## Connect the next part

1. Build it on the server, with its rights and its rules. `api/sample-server.test.ts` lists the ones the stand-in only
   imitates: locked months, one decision for each request, approval rights.
2. Write its hook in `@/hooks`, and let the page call that hook. Do not send real data through `api/hr-api.ts`: a page
   that imports it would bring the made-up people into the production build.
3. Move its route from `SampleApp.tsx` to `HrApp.tsx` with its permission, take `sample` off its line in `NAV`, and
   remove its lines from `api/hr-api.ts`.

### The two tabs that wait

`job/` and `documents/` already work with the planned addresses and answers of the server. `use-job.ts` and
`use-documents.ts` name the address of each call. To connect a tab, put the API call in place of the stand-in there, move
the file to `@/hooks`, and show the tab in `employees/EmployeePage.tsx`. When both are there, `pages/EmployeeTabsPage.tsx`
and its line in `NAV` go.

The Roles page still shows what the roles start with. It has to read the company's own roles before customers see it.

## Good to know

- In the light theme only, as designed. On narrow windows tables scroll inside their card.
- The design uses Inter. The module asks for it and falls back to the site's font; no font files are added.
- Paying a run records a reference and a date. It does not move money.
