# HR module

The HR website from the Figma design, as a module of the web app at `/hr`.

| Part | State |
|---|---|
| Employees, app logins, change history, payroll | **Connected** to the API. Part of every build |
| The lock of the HR pages, and who works for HR and sees salaries | **Connected** to the API. Part of every build, for companies with an HR role |
| Roster, shifts, holidays, shops and check-in rules, and how each person checks in | **Connected** to the API. Part of every build, for companies with attendance switched on |
| Dashboard, attendance, leave and permission, approvals, settings | **Made-up data**, because the server has nothing for them yet. Development only: a production build leaves them out |

## See it

- Connected pages: run the API and the web app (`npm run dev`), then sign in.
- Made-up pages: run `npm run dev` in `apps/web` and open `/hr`. No sign-in and no API are needed. What you save stays
  until the page is reloaded. `?sample=` starts from another situation: `parts-off`, `no-employees`, `no-requests`,
  `month-locked`.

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
| `/hr/settings/roles` | Who works for HR and who sees salaries, what each person still has to do, the invitations to work for HR, and the roles that give rights | the Owner. In the menu for a company with an HR role, and without one while somebody still has something to take away |

The switch is the `hr-attendance` feature flag, off by default. The pages ask `GET /hr-setup/available`. While it is off,
"Shifts and roster" is not in the menu, the four addresses say so, and the card "How this person checks in" does not
show. That is the same in development: these pages need a sign-in and the API there too.

"Use my location" on a shop works only when the site's `Permissions-Policy` header has `geolocation=(self)`. While the
header forbids it, the button is not shown.

App logins show only for companies with the `hr-app-logins` feature flag. A login that is already open, and the phones it
is used on, still show on the employee's page without it. A new phone waits until the Owner or HR approves it.
While attendance is switched on, the tab "Login and phones" always shows, if only with the card "How this person checks
in".

## The door

In a company with an HR role, the Owner, HR and everybody who sees salaries open HR with a code from their two-step
verification. It locks after 30 minutes without use. For everybody else nothing is asked and nothing changes.

- `@/lib/hr-door.ts` knows how the door stands and holds the requests that wait for it. It imports no page and no API.
- `@/api/client.ts` sends `X-Idle-Ms` with every HR address, and hands a refusal (403 with a code of the door) to it. A
  request refused with `HR_LOCKED` or `HR_CODE_REQUIRED` waits and is sent again, one time. No page has to know. What
  only loads goes on however HR was opened. A save goes on only after a code typed in the same tab; after one from another
  tab it ends with a message, and the form stays.
- **A new HR address on the server** must be added to `HR_ADDRESS` in `@/lib/hr-door.ts`.
- **A new kind of HR data** must be added to `HR_DATA` in `door/hr-access.ts`, so that locking takes it out of memory.
- `door/HrDoor.tsx` stands around every connected page. The page is loaded at once and waits for nothing. When HR locks,
  the page is closed and all HR data leaves the query cache. If something was typed, a window is open or a save waits,
  the page stays behind the lock, out of sight, and keeps only the data it uses itself. Typing counts inside a `<form>` or
  a table (`door/typing.ts`); a search or a filter stands outside and has to be in the address.
- `door/use-door-watch.ts` asks `GET /auth/hr-access` once a minute, which also counts as a use while somebody types. The
  tabs of one browser tell each other when one of them locks or opens. Without an answer the page locks by itself 30
  minutes after the last use the server has heard of. A company without an HR role is asked every 10 minutes.
- `door/use-hr-can.ts` has what the signed-in person may do. Without an answer the old rules count.

## People who work only for HR

Somebody with the role STAFF and `isHr` in `/auth/me` works for HR and has nothing else in the site
(`worksOnlyForHr` in `@/lib/roles`). The Owner invites them at `/hr/settings/roles`.

- `Protected` in `@/routes/guards` opens the HR pages, `/settings` and `/notifications` for them. Every other address
  leads to `/hr`. A new page of their account must be added there.
- The two account pages stand in `@/components/HrAccountLayout`, outside the lock, because two-step verification is set up
  there. `AppLayout` chooses that frame by itself.
- The server refuses them the shop list, the plan, the support chat, service notices and the email choices. Nothing of that
  is asked for them. A page of HR must not use it either: the staff form reads the shops from `/employees/shops`.

## Hidden pay

The Owner can hide the pay of one person, on the tab "Bank and pay" of the employee.

- For everybody else the server leaves the pay, bank and ID fields out of the record and sets `payHidden`. The page has a
  mark and no pay part then. `employeeChanges` sends none of these fields then, also not empty: a save with one of them
  is refused.
- `useIsPayHiddenFromMe` in `door/use-hr-can.ts` says whether that is so for whoever is signed in. `payHidden` comes only
  with `payroll:read`, so ask `wasShown` too before you show bank fields: one that was left out is not an empty one.
- No new run holds these people; one that was paid before may. `payroll/OwnerOnlyNote.tsx` tells others how many they are, and the Owner who.

## Files

- `HrApp.tsx` has the connected routes with their rights; `SampleApp.tsx` the made-up ones.
- `HrLayout.tsx` is the frame: sidebar, top bar, and the menu of narrow windows. Add a page to `NAV` there.
  The name on top, "Switch app" and the button in the top bar open the switcher of the site (`@/components/ApplicationLauncher`).
- `employees/`, `history/`, `payroll/`, `roles/` and `roster/` are the connected pages. They use the site's hooks, such as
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

## Good to know

- In the light theme only, as designed. On narrow windows tables scroll inside their card.
- The design uses Inter. The module asks for it and falls back to the site's font; no font files are added.
- Paying a run records a reference and a date. It does not move money.
