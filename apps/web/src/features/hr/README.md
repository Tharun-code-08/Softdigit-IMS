# HR module

The HR website from the Figma design, as a module of the web app at `/hr`.

| Part | State |
|---|---|
| Employees, app logins, change history, payroll | **Connected** to the API. Part of every build |
| Pay setup, the kinds of pay parts, the salary of an employee, and who is in PF and ESI | **Connected** to the API. Part of every build, for companies with the new payroll switched on |
| The job history of an employee, with the joining day and the last day | **Connected** to the API. Part of every build, for companies with it switched on |
| The documents of an employee, and PAN, PF, ESI and ID numbers | **Connected** to the API. Part of every build, for companies with the job history switched on |
| Payslips of the new payroll: giving them out, the PDFs, emails, and the tab of an employee | **Connected** to the API. Part of every build, for companies with the new payroll switched on |
| What is due for PF and ESI, the challans, and the files for the PF portal | **Connected** to the API. Part of every build, for companies with the new payroll switched on |
| Reports about pay: salary register and cost by shop, as Excel or CSV too | **Connected** to the API. Part of every build, for companies with the new payroll switched on |
| The bank accounts of an employee, each from its own day | **Connected** to the API. Part of every build, for companies with the new payroll switched on |
| The code for steps about money, and who works for HR and sees salaries | **Connected** to the API. Part of every build, for companies with an HR role |
| The privacy notice, and who has read it | **Connected** to the API. Part of every build, for companies with the notice switched on |
| Roster, shifts, holidays, shops and check-in rules, and how each person checks in | **Connected** to the API. Part of every build, for companies with attendance switched on |
| Attendance: the day, the month, corrections, selfies | **Connected** to the API. Part of every build, for companies with attendance switched on |
| Leave: requests and what is recorded, the calendar, who is away, types, balances and opening balances | **Connected** to the API. Part of every build, for companies with leave switched on |
| Home | **Connected** to the API. Part of every build, for companies with it switched on |
| Approvals: what waits for HR about attendance and phones, and what HR decided | **Connected** to the API. Part of every build, for companies with attendance switched on |
| Extra time, and the choice after work on a paid holiday: in Approvals and in the panel of a day | **Connected** to the API. Part of every build, for companies with it switched on |
| Messages: the list behind the bell, and emails to HR and the Owner | **Connected** to the API. Part of every build, for companies with it switched on |
| Reports: attendance, late, absent, as Excel, CSV or PDF too | **Connected** to the API. Part of every build, for companies with attendance switched on |
| Month close: what is open in a month, closing it, opening it again, and changes to a day that is paid | **Connected** to the API. Part of every build, for companies with it switched on |
| Permission: a month with what everybody used, one request, recording and changing it | **Connected** to the API. Part of every build, for companies with it switched on |

## See it

Run the API and the web app (`npm run dev`), then sign in. No page runs on made-up people any more.

## Connected pages

Search, filters and tabs are kept in the address, so a link can open them and Back leads to the same list.

| Address | Page | Needs |
|---|---|---|
| `/hr` | Home: what is to do, how many people there are, who is in today, what somebody owes that no run takes any more, and paid runs of which somebody still waits for a payslip. Loads again every minute. Without `employee:write` or the switch it leads to the first page somebody may open | `employee:write`, and the switch `hr-people`. In a company with an HR role only the Owner and HR. The cards on top: the Owner |
| `/hr/employees` | List, search, export, inviting to the phone app | the employees module |
| `/hr/employees/new`, `/hr/employees/:id/edit` | The employee form | `employee:write` |
| `/hr/employees/:id` | One employee. `?tab=job`, `leave`, `salary`, `payslips`, `bank`, `documents`, `login` or `history`. The tab `login` also has the card "How this person checks in" | the employees module; each tab its own right. The tab `job`: `employee:write` and its own switch. The tab `leave`: as the pages of leave. The tab `documents`: `employee:private` and the same switch, changes also `employee:write`. The tab `salary`: `payroll:read` and the switch `hr-payroll`; `&month=2027-01` is the month it is about, as on Pay setup, and the one a first amount starts with. The card: `employee:read`, changes `employee:write`, and the switch |
| `/hr/history` | Every change in HR | `employee:write` |
| `/hr/payroll?leaver=` | Runs. `leaver` opens the window "Leaver run", with the id of the person or `choose` | `payroll:read` |
| `/hr/payroll/runs/2026-12?part=Check&open=` | One run: build, review, approve, send back, pay. `part` and `open` are for a run of the new payroll: `Inputs`, `Check`, `Payslips` or `Payments`, and the employee whose window is open | `payroll:read`, changes `payroll:manage` |
| `/hr/payroll/runs/2026-12?part=Payslips` | An approved run of the new payroll: which payslips the people have, giving out the others, download and email. A PDF is made after the release, one at a time, and the page looks again until it is there | `payroll:read`; giving out `payroll:manage`; the files also `employee:private`, because they have the whole PF and ESI number |
| `/hr/advances?show=all&open=` | "Advances": advances, pay that was too much, and deductions that did not fit. `show=all` also has the closed ones, `open` is the one whose panel is open | the same, and the switch `hr-payroll`. Somebody whose pay is hidden stands there only for the Owner |
| `/hr/payroll/structures?employee=` | What one person is paid. With the new payroll it leads to the tab `salary` of the person, with its `month` | the same |
| `/hr/payroll/covers?month=2027-01&show=open` | "PF, ESI and tax": who is in, whose professional tax has to be decided, and what is proposed. `show=open` has only the people about whom somebody has to decide. `month` counts only before the start | the same, and the switch `hr-payroll`. Only the Owner and HR see proposals and decide |
| `/hr/statutory?open=PF-2027-01&kind=PROFESSIONAL_TAX` | "Registers and dues": what is due for PF, ESI, professional tax, the welfare fund and income tax by the approved runs, the challans, the files for the PF portal, and lists of the people behind the taxes. `open` is the due whose panel is open, `kind` the only one that is listed. A month whose run was sent back stays while it has payments or files. While somebody of the month is in the Owner's run, only the Owner sees and enters payments | `payroll:read`, changes `payroll:manage`, the files also `employee:private`; and the switch `hr-payroll` |
| `/hr/payroll/components` | Earnings and deductions. With the new payroll "Pay parts", each with its kind | the same |
| `/hr/payroll/trial?month=2026-12` | "Try a month": a month before the start worked out in the new way, beside the present run. What is typed stays on the page, and nothing is saved | `payroll:manage`, and the switch `hr-payroll` |
| `/hr/payroll/setup?month=2027-01` | What the new payroll needs before it can start, and its start. `month` is the one to start with; after the start nothing looks at it | the same, and the switch `hr-payroll`. Only the Owner starts it, takes the start back, and chooses who approves payroll and whether changes of pay wait |
| `/hr/payroll/changes` | "Waiting for you": the changes of pay and accounts that count only once the Owner has said yes | the same, and the switch `hr-payroll`. Only the Owner; everybody else reads that. In the tabs while changes wait or something is left |
| `/hr/payroll/opening?month=2027-01&show=missing` | "Opening totals": what each person was paid in the tax year before the first month of the new payroll. `show=missing` has only the people without them. `month` counts only before the start | the same, and the switch `hr-payroll`; changes `payroll:manage` |
| `/hr/payroll/opening/import?month=2027-01` | The same for many people from Excel | `payroll:manage`, and the switch `hr-payroll` |
| `/hr/roster?week=2026-12-21&shop=none` | Who works which shift in one week, usual shifts and single days. `shop` is the id of a shop, or `none` for people without one; without it all shops show. `?assign=yes` opens the window to assign shifts | `employee:read`, changes `employee:write`, and the switch. In a company with an HR role only the Owner and HR change something, and HR their own days only from tomorrow on |
| `/hr/roster/shifts` | Shifts, and new times from a day on. `?archived=yes` shows the archived ones too | the same |
| `/hr/roster/holidays?year=2026` | Holidays of last year, this year or next year | the same |
| `/hr/roster/shops` | Where each shop is, its check-in rules and its first day of attendance | the same |
| `/hr/attendance?date=2026-12-23&shop=none` | Who is in on one day. `show` is a group (`in`, `late`, `out`, `leave`, `later`, `off`, `no-shift`, `hr-marks`, `look`), `q` a name, `open` the id of an employee whose day is open, `hand` opens "Enter by hand" (`choose`, or an id) | `employee:write`, and the switch. In a company with an HR role only the Owner and HR |
| `/hr/attendance/month?month=2026-12&shop=` | Every day of a month for everybody. `open` and `day` open one day. "Change many days" from last month on | the same |
| `/hr/attendance/selfies?date=` | Check-ins with a photo | the same, and `attendance:private` |
| `/hr/leave/requests?status=APPROVED&type=&shop=none&search=` | All leave that people asked for or HR recorded, the newest first, with a yes and a no to what waits, and "Record leave" for one person or many, which counts at once or goes to whoever decides. `status` can also be `WAITING`, `REJECTED` or `CANCELLED`, `type` is the id of a leave type, `open` the leave whose panel is open. `/hr/leave` leads here | `employee:write`, and the switch `hr-leave`. In a company with an HR role only the Owner and HR, and HR their own leave only from tomorrow on |
| `/hr/leave/calendar?month=2027-01&shop=none` | Leave, holidays and days off of one month, also of one that lies ahead. `open` as above | the same |
| `/hr/leave/away?date=2026-12-28&shop=none` | Who does not work on one day, to print. It never says which leave it is | the same |
| `/hr/leave/balances?search=&shop=none` | What everybody has left, one column for each leave type. `open` is the id of an employee whose lines are open, `year` their leave year | the same |
| `/hr/leave/balances/import` | Opening balances from an Excel file: template, check, save | the same |
| `/hr/month-close?month=2027-01&kind=DAY&shop=none` | Month close: what still has to be settled in a month, or the sums of everybody once it is closed | `employee:write`, and the switch `hr-month-close`. In a company with an HR role only the Owner and HR |
| `/hr/leave/permission?month=2027-01&shop=none` | Permission: how many everybody has used and has left in a month, and what they asked for. `open` is the one that is open | the same, and the switch `hr-permission` |
| `/hr/leave/year-end?year=2026&type=` | The end of a leave year: what everybody had left, what comes over and what lapses, and the yes of HR | the same |
| `/hr/leave/types` | Leave types and their rules from a day on. `?archived=yes` shows the archived ones too | the same |
| `/hr/approvals?tab=decided&kind=CORRECTION&shop=none` | What waits, the longest first, with `tab=managers` what a manager has to answer (only with leave), and what was decided in the last 30 days. `leave` is the request for leave whose panel is open, `permission` that for permission. `kind` is `CORRECTION`, `CHECK_IN`, `CHECK_OUT`, `DAY`, `EXTRA_TIME`, `HOLIDAY_WORK`, `LEAVE`, `PERMISSION`, `AFTER_LOCK`, `NEW_PHONE` or `NOTICE` (only what waits), `for=owner` leaves what the Owner alone can decide, `open` a person and a day (`id:2026-12-23`) | `employee:write`, and the switch. In a company with an HR role only the Owner and HR |
| `/hr/reports?from=2026-12-01&to=2026-12-25&shop=none&search=` | How many days everybody was present, absent, late or off, for at most 92 days. Without a period: this month up to today | the same |
| `/hr/reports/late`, `/hr/reports/absent` | Every late or absent day. `open` is a person and a day (`id:2026-12-23`), the rest as above | the same |
| `/hr/reports/joiners-and-leavers` | Who joined and who left, with the job of that day. The period, the shop and the search as above. No pay is in it, so it also has people whose pay is hidden. Unlike the reports above, its file needs a fresh code, and each one stands in the change history | `employee:write`, and the switch `hr-people`. In a company with an HR role only the Owner and HR |
| `/hr/reports/salary-register?from=2027-01&to=2027-03&shop=none&search=`, `/hr/reports/cost-by-shop` | Every payslip of the approved runs line by line, and what each shop costs, for at most 12 salary months. Without months: last month. A file needs a fresh code, and each one stands in the change history | `payroll:read`, and the switch `hr-payroll` |
| `/hr/employees/import` | New people from an Excel file: template, check, save | `employee:write`, and the switch `hr-people`. In a company with an HR role only the Owner and HR |
| `/hr/setup` | What is entered and what is still missing, with the page of each line. `?show=Still+open` leaves out what is done | `employee:write`, and the switch `hr-people`. In a company with an HR role only the Owner and HR |
| `/hr/settings/company` | What happens with a new phone and after a forgotten check-out, how many days back somebody can ask for a correction, and who stands for HR: today, coming and earlier values. `/hr/settings` leads here | `employee:write`, and the switch `hr-people` |
| `/hr/settings/departments` | Departments: add, rename, archive. `?archived=yes` shows the archived ones too | the same |
| `/hr/settings/leave` | The first day of leave, the month with which the leave year starts, and what happens when leave is not enough. The first two close with the first balance or the first leave | the same, and the switch `hr-leave` |
| `/hr/settings/privacy-notice` | The privacy notice: draft and versions. `?view=Who+has+read+it` shows the answers, with `show` and `search`, and records signatures on paper | `employee:write`, changes for the Owner and HR, and its own switch |
| `/hr/settings/roles` | Who works for HR and who sees salaries, what each person still has to do, the invitations to work for HR, and the roles that give rights | the Owner. In the menu for a company with an HR role, and without one while somebody still has something to take away |

The switch is the `hr-attendance` feature flag, off by default. The pages ask `GET /hr-setup/available`. While it is off,
"Attendance", "Shifts and roster" and "Approvals" are not in the menu, their addresses say so, and the card "How this person checks in"
does not show. "Reports" then has only joiners and leavers, when `hr-people` is on. That is the same in development: these pages need a sign-in and the API there too.

"Use my location" on a shop works only when the site's `Permissions-Policy` header has `geolocation=(self)`. While the
header forbids it, the button is not shown.

Permission has the `hr-permission` feature flag, off by default. It needs leave to be on too.
Leave has its own switch, the `hr-leave` feature flag, off by default. It needs `hr-attendance` and `hr-people`. The pages ask
`GET /hr-leave/available`, which also has the first day of leave. While it says no, or the server does not know the address
yet, "Leave" is not in the menu, and the settings and the change history have nothing about it. The pages of attendance then have no button
for leave. Leave that is recorded already still shows there: the result of a day does not hang on the switch.

The privacy notice has its own switch, the `hr-notice` feature flag, also off by default. The page asks
`GET /hr-notice/available`. While that says no, or the server does not know the address yet, the page is not in the menu.

The job history has its own switch too, the `hr-people` feature flag, off by default. No address says whether it is on: the
page asks for the job, and `NOT_SWITCHED_ON` means that it is off. With it on, the tab "Job history" shows, and the form
"Edit" no longer has the shop, the department, the manager, the joining day, the last day and the other fields of the job.
When nobody can tell, the tab says why and the form keeps those fields: the server takes them either way.

The tab "Documents" goes with the same switch, and so do the fields for gender, father's or husband's name, PAN, PF number,
ESI number, the last four digits of Aadhaar and another ID. The form shows them only when the server sends a `version`
with the record: one from before these fields refuses their names.

The new payroll has the `hr-payroll` feature flag, off by default. The payroll pages ask `GET /payroll/setup`: `PAYROLL_OFF`,
or a server that does not know the address, means that it is off. While it is off, or nobody can tell, payroll is as it was
without it. With it on, what somebody is paid is set on the tab "Salary" of the employee, because every change needs a
reason, and the page "Pay structures" and the field "Basic pay" of the form go. Every new page and field for it asks
`usePaySetup` first.

With the new payroll on, the card "Bank" on the tab `bank` has every bank account and UPI ID with its first day, for people
with `employee:private` and `payroll:read`. Accounts are entered there and taken back there: the Owner and HR, with a fresh
code, and HR not their own. The form has a note in place of the bank fields. While it is off, or the server does not know
`GET /payroll/employees/:id/bank-accounts`, the card shows the record and the form changes it.

Extra time and work on holidays have the `hr-month-close` feature flag, off by default. It needs leave to be on too. No
address says whether it is on: `extra` is true in the numbers of Approvals, and is there in the answer for one day. While it
is not, Approvals has no such kinds and the panel looks as it did without them.

The face check has the `hr-face` feature flag, off by default. No address says whether it is on: the page asks for
`GET /attendance/faces`, and `NOT_SWITCHED_ON` means that it is off. With it on, people with `attendance:private` see the card
"Face check" on the tab "Login and phones", the filter "Faces to confirm" on the page "Selfie check", and both pictures beside
a mark about the face. The first day, and whether a check-in is only marked or held back, is the company setting `FACE_CHECK`.

Messages have their own switch, the `hr-messages` feature flag, off by default. With it on, and only then:

- HR and the Owner see behind the bell what waits in Approvals, in one line that leads there. Each person has at most one
  unread line of it, and it goes away when nothing waits any more. While something waits, one email a day goes out at 9:00.
  What only the Owner can decide goes to the Owner alone, and a new request of that kind is sent to them at once.
- The Owner is told who was added, who leaves or stays and whose joining day changed, when somebody else entered it. The
  email about it comes in the evening. What the Owner is told of pay and bank details does not need this switch.
- The HR app has a list of what concerns the person: `GET /hr/me/notices`. It is worked out from the history, the requests
  and the days each time. Only what somebody has opened is stored.
- The phone rings for what is new in that list, once the server has the key of a Firebase project (`HR_PUSH_FIREBASE_KEY`).
  The app gives and takes back its address with `PUT` and `DELETE /hr/me/push-token`, and `parts.push` of the start call says
  whether pushes go out. A locked phone shows a fixed phrase for each kind (`hr-messages/push-text.ts`). From 21:00 to 07:00
  only the own request, the own shift and the login make it ring (`push-times.ts`); the rest comes at 07:00.

What a person wants to hear about on their phone is kept without that switch: `GET /hr/me/notification-choices`. Which notices
a switch can keep from the phone, and which never, is in `hr-messages/notification-topics.ts`. The list always shows all.

What waits needs attendance switched on too.

The HR app shows people their own record, `GET /hr/me/profile`: the work as HR entered it, and of the mobile number, the
email, the PAN and the bank account only the end or the first letters. It has no switch, and never what is said of pay.

App logins show only for companies with the `hr-app-logins` feature flag. A login that is already open, and the phones it
is used on, still show on the employee's page without it. A new phone waits until the Owner or HR approves it, unless the company accepts new phones at once (`/hr/settings/company`).
While attendance is switched on, the tab "Login and phones" always shows, if only with the card "How this person checks
in".

The HR app shows a manager the people who report to them, and an Owner everybody: `GET /hr/team/today` and, for the chart,
`GET /hr/team/on-time`. The days are those of the attendance page. It never has a photo, a distance, pay or the type of
leave. It needs attendance switched on, and somebody who gets another manager is gone from it at once.
`GET /hr/team/people/:id` is one of them: today, a month of days, and the dates and states of their leave and permission.
Unpaid leave is told as leave there, and nothing says what HR still has to look into.

## The door

In a company with an HR role, the Owner, HR and everybody who sees salaries need two-step verification to use HR. Opening
HR asks for no code, and it does not lock when it is left alone. Steps that move money or change who may (bank accounts,
payments, roles, salary files and the like, marked `@RequireHrCode` on the server) ask for a code, which then counts for
5 minutes. For everybody else nothing is asked and nothing changes.

- `@/lib/hr-door.ts` knows how the door stands and holds the steps that wait for a code. It imports no page and no API.
- `@/api/client.ts` hands a refusal (403 with a code of the door) to it. A request refused with `HR_CODE_REQUIRED` waits
  and is sent again, one time, after a code typed in the same tab. No page has to know.
- **A new HR address on the server** must be added to `HR_ADDRESS` in `@/lib/hr-door.ts`.
- **A new kind of HR data** must be added to `HR_DATA` in `door/hr-access.ts`, so that a closed door takes it out of memory.
- `door/HrDoor.tsx` stands around every connected page. The page is loaded at once and waits for nothing. When something
  has to be set up first (two-step, an own password, a new sign-in), the page is closed and all HR data leaves the query
  cache. If something was typed or a window is open, the page stays behind, out of sight, and keeps only the data it uses
  itself. Typing counts inside a `<form>` or a table (`door/typing.ts`).
- `door/use-door-watch.ts` asks `GET /auth/hr-access` when HR opens, every 10 minutes, and on coming back to a closed door.
- `door/use-hr-can.ts` has what the signed-in person may do. Without an answer the old rules count.

## People who work only for HR

Somebody with the role STAFF and `isHr` in `/auth/me` works for HR and has nothing else in the site
(`worksOnlyForHr` in `@/lib/roles`). The Owner invites them at `/hr/settings/roles`.

- `Protected` in `@/routes/guards` opens the HR pages, `/settings` and `/notifications` for them. Every other address
  leads to `/hr`. A new page of their account must be added there.
- The two account pages stand in `@/components/HrAccountLayout`, outside the door, because two-step verification is set up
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
- `approvals/`, `attendance/`, `documents/`, `employees/`, `extra/`, `history/`, `home/`, `job/`, `notice/`, `payroll/`, `reports/`, `roles/`, `roster/` and `salary/` are the
  connected pages. They use the site's hooks, such as `@/hooks/use-employees`, `@/hooks/use-employee-job`, `@/hooks/use-employee-documents`, `@/hooks/use-payroll`,
  `@/hooks/use-pay-setup`, `@/hooks/use-employee-pay`, `@/hooks/use-hr-notice`, `@/hooks/use-hr-setup`, `@/hooks/use-roster`, `@/hooks/use-check-in-rules`, `@/hooks/use-attendance`, `@/hooks/use-attendance-reports`, `@/hooks/use-hr-extra`, `@/hooks/use-hr-home`
  and `@/hooks/use-hr-approvals` (`@/hooks/use-approvals` belongs to the approvals of the site).
- `home/` is the start page. For a part that is switched off, or that this person may not see, the server sends `null`: leave
  its card out, because a 0 would be read as a real count. Each number that leads somewhere leads to the same people. Somebody
  whose pay is hidden is on the cards only for the Owner. "Today" and the pages behind the numbers have everybody. The cards
  stand in `hr-columns` (`hr.css`).
- `job/` is the tab "Job history". Its windows send the version of the job they were opened with. When somebody else has
  changed it since, the server refuses; "Reload" takes in the new job and keeps what was typed (`job/opened-record.tsx`,
  which the windows of a document use too).
  `job/job-text.ts` says before a save what a last day brings: the login, coming changes, people without a manager, paid
  months. The server decides all of it; change both together. How far back a day may lie is `job/use-first-day.ts`: the first day of
  last month, or of an older month that still waits to be closed.
- `employees/CheckInCard.tsx` shows how one person checks in. A person under 18 always has "HR marks the days": the server
  decides that, and the card only says why there is no button.
- `documents/` is the tab "Documents". A file is asked for only when somebody presses "Open" or "Save", because it needs a
  fresh code and the server records each time. It is never kept in the query cache. A picture opens in a window and a PDF
  is saved: the desktop app has no new tabs.
- `employees/NumberField.tsx` and `employees/HiddenNumber.tsx` are for the numbers that are saved encrypted. The page has
  only the masked number, so the form sends a new one, `null` to remove the saved one, or nothing.
- `accounts/` is the card "Bank" on the tab "Bank and pay", with `@/hooks/use-bank-accounts`. Its windows send the version of
  the person. A line with nothing in it says that there is none from its day, and an answer with the same version that nothing
  was different. "Show full number" gives the number of the record, and is offered only when `isInRecord` in
  `accounts/account-text.ts` says that it belongs to the account shown. The accounts are loaded again before it is shown. A typed number is not kept in the cache of the
  mutations either.
- `leave/` has the leave types, the balances and the opening balances, with `@/hooks/use-leave`. The server works out every balance.
  Days of leave are in `@/hooks/use-leave-requests`. "Record leave" and "New dates" save only after the server has said what the
  leave takes. A refusal about one person stands in their line, and the others are saved. `leave/LeaveDrawer.tsx` is the one panel
  of a leave, for the list, the calendar and the tab of a person. The windows open from pages without `LeaveStarted` too, so they
  must not use `useLeaveStart`.
  `leave/leave-form.ts` says which fields a kind of leave has, and sends for the others what the kind fixes: change it
  together with the server's `modules/hr-leave/leave-rules.ts`. An opening balance goes back with the number the window
  showed, so nobody writes over what somebody else has entered. The page of year end (`@/hooks/use-leave-years`) sends `checked`
  back with the yes, so nobody confirms numbers that they did not see.
- `import/` adds new people from Excel. The server reads and checks the file, and says every problem of every row. Nothing is
  kept between the check and the save, so the file is sent twice; the key that goes with it adds nobody twice.
  `import/use-file-import.ts` has these steps and `import/Problems.tsx` the table of problems, for the opening balances too.
- `roster/shift-times.ts` works out the hours and the warnings of a shift while typing, by the same rule as the server's
  `modules/hr-setup/shift-times.ts`. Change both together.
- `roster/roster-hints.ts` works out the hints for a week: no day off, and more than 48 hours of work. Only the browser has
  them, and they never stop a save.
- `attendance/day-text.ts` has every word for a day: its result, its groups, and why it waits for HR. The server works the
  day out and never sends a sentence for it. A new state or mark there needs its word here and in `ui/status.ts`.
  A day that HR left as it is has `kept` with the reason: a shift on a holiday on which nobody worked, or leave on which somebody did.
  `leave` has the leave of each half, also of a day that is still to come and has no result yet.
  Which group somebody is in is `place`, from the server too, so that this page and Home count the same.
- `attendance/clock.ts` shows instants by the clocks of the company, with the date when it is another day than the one shown.
- `attendance/CorrectDialog.tsx` is the one window for times and results by hand, for one day or many. It saves only after
  the server has said what each day would be, and sends back `seen` of that answer: when a day has changed since then, the
  server does not save it, and HR looks again.
- `payroll/setup/` is the page "Pay setup". Everything on it has one version, so a window closes only once the new version is
  loaded: the next window sends it. What is missing depends on the month, and the server says it. The settings "Days of the
  month" and "Who approves payroll" stand there and not under Company settings.
- `payroll/change-words.ts` has every word about a change that waits for the Owner, for the page of the Owner, the tabs
  "Salary" and "Bank and pay" and the windows. The server says what counts now and what was asked for, in words. It answers
  `waits: true` in place of what was saved, so a window that saves pay has to look for that. Entering the account that counts
  already takes back the one that waits. Who only reads pay is not sent what was asked for.
- `payroll/opening/` has the opening totals. The server says which numbers the first month asks for, by the names they have
  in the file (`columns`). No page says that everybody has them to whoever does not see everybody (`tellsAll`).
- `salary/` is the tab "Salary" and the page "PF, ESI and tax". The server says what is proposed, for which month and why; nothing
  of that is worked out here. Everything decided about one person has one version. The answer to a decision is not kept, because
  it is not about the month in the address: the page loads its own month again. Only the Owner and HR are told of
  proposals, reasons of a decision and a disability; for everybody else null means "not told" and never "nothing open".
  Nor is anybody else told anything about ESI of a person (`tellsEsi`), and Pay setup never says "Done" to whoever does not
  see everybody who is undecided (`tellsCovers`). The same holds for professional tax (`tax`): who is free from it or pays nothing
  says a lot about somebody, so everybody else gets null and has neither the card nor the column. They see it on the payslips.
- `payroll/pay-part-text.ts` has the kinds of pay parts and how each can count for PF, ESI and the taxes, by the same table as the
  server's `modules/payroll/setup/pay-parts.ts`. Change both together.
- `payroll/month/` is what HR types for a person and a month of the new payroll, with `@/hooks/use-pay-inputs`. The server says which
  numbers count for whom (`takes`). The drawer sends one request for each number that differs, each with the id of the number
  it showed, so nobody writes over what somebody else has typed; everything is loaded again once at the end.
  `payroll/month/line-text.ts` says what a line of a payslip comes from, only from the `detail` that the server stored with it:
  no page works out money again. `RunPage` shows `MonthRun` for a run whose `method` is `FULL`, and never looks at the switch: the
  server says with `actions` what can be done, and answers the inputs with `PAYROLL_OFF` while it is off.
  `CompanyPart.tsx` is what the company pays on top, for a run and for one payslip. A draft that was calculated before there were PF
  and ESI has no `employer` and no `wages`, and shows neither. The notes of a payslip are of now, so they are hidden while the run is
  out of date.
- `payroll/owed/` is the page "Advances", with `@/hooks/use-advances`. What is left, the limits and the next planned cut are the
  server's. A run takes only what fits into the pay, so no page says that a rest will be taken, only that it is still open. The page
  adds nothing up: a total could tell of somebody who is not shown. Giving, paying back and closing go with a key made once.
- `payroll/month/`: what can be typed for a person depends on how far the month of this person is (`state`), not on the run:
  `mayTypeNow` in `input-text.ts`. A person can have more than one payslip in a run, each with its `month`.
- Leaver and extra runs (`type`) stand beside the monthly ones: `isOtherRun` in `payroll/payroll-format.ts`. Their address has the id,
  a month in the address is always the monthly run. `payroll/run/OtherRunDialogs.tsx` starts and deletes them, `RunInputs.tsx` is
  what is typed for the run itself (`runId`), which counts nowhere else. `/hr/payroll?leaver=<id>` opens the window with the person.
- A window that adds something each time it is saved, such as an amount or a run, sends it through `useTries` (`payroll/month/use-tries.tsx`):
  the same content again has the same key, and after a lost answer another content is sent only after a question. It opens only over the newest
  list (`isNewest`), because what got no answer can be in the list already, and a window that is opened anew sends another key.
- `payroll/run/` has the steps of a run of the new payroll. `CheckPart.tsx` shows what must be put right and what to look at. The
  server leaves out what somebody may not know, so the page filters nothing and only says that such points are for the Owner and HR.
  Each point is ticked alone and named by its `hash`, which is another one as soon as anything about the point is. The hashes of the
  ticks stay in the browser tab until the run goes for review (`use-ticks.ts`). After
  `FINDINGS_CHANGED` the list of the refusal is shown and what is new has a mark. Approving names the total and the review that were
  shown, sending back the state. The run and its check are two requests: only with the same `calculation` and `reviewedAt` do they
  belong together, and until then there is no step but sending back. A server without `paid` in the run has no payments: then the page says `Pay nobody by this run`.
  When something changed since the review (`outOfDate`), approving needs a tick (`out-of-date.tsx`). `knowsOutOfDate` goes only to a server that
  sends `asksOutOfDate`, because an older one refuses a field that it does not know. `CHANGED_SINCE_REVIEW` keeps the window open and asks there.
- A run with `ownerOnly` is the Owner's own, for the people whose pay is hidden. Only the Owner ever gets one, and only from
  `useAllPayrollRuns`: `usePayrollRuns` has at most one run for each month, the one of HR. So the address of such a run has its id and
  not its month. For everybody else nothing on the page may tell that it exists.
- `payroll/trial/` works out nothing itself: the server answers with both sides and the causes of each difference.
- `payroll/payments/` is who was paid from an approved run, with `@/hooks/use-run-payments`. Nothing there moves money. Somebody who stands
  in a bank file leaves it only after a tick of `NotPaidTicks`, for a second file, a payment by hand, a hold and when the run goes
  back: without it the file can still be uploaded, and the person is paid twice. The windows keep the list with which they were
  opened, and close when the server says that it is another one now. While the new payroll is switched off this part goes on working.
  What stopped a step is said above the parts of the run (`onNotice`), because this part goes away when the run went back to draft.
  A person has one payment for a run, over all payslips in it, also those for earlier months. So the hold of a month that is paid late
  stops the whole payment, and the point `HELD` under Check says which month it is.
  Recording a payment gives out all payslips of these people too. This part names whoever is left, each once: paid by an older server, or without money from the run.
- **The books** are the general ledger of Accounting (`@/hooks/use-pay-books`). `payroll/setup/AccountsCard.tsx` chooses the account of each
  kind of line, and is not there while the company has no books in use. `books` of a run says where it stands; whoever approves ticks
  `mustKnow`, because the books show pay to everybody who can open them. `payroll/payments/MoneyAccount.tsx` asks which bank or cash
  account the money left, only for a day on which the books are in use, `dues/DueMoney.tsx` the same for a paid due, and
  `payroll/owed/OwedAccount.tsx` for an advance and for money that comes back outside payroll. No page of Accounting links to a run: the Owner's own does not
  exist for others.
- `payroll/setup/PayDayCard.tsx` is the setting "Pay day", which counts for the salary of whole months.
- `approvals/` is one list of what waits for HR. The server puts it together from the days, the requests and the phones each
  time, so nothing has to be ticked off: what is decided is gone from it. Many lines go together only within one kind, and
  a line with `alone` never. `approvals/approval-text.ts` has its words. `approvals/AnswerDialog.tsx` is the one window for a
  yes or a no, and the panel of a day uses it for a request too. The number in the menu comes from
  `GET /hr-approvals/counts`, and "To do" on Home has the same numbers: a thing that waits stands in one place only. Somebody
  who does not agree to the privacy notice and checks in by phone is a line without a yes or a no: it goes away when HR
  chooses another way for them. `?for=owner` shows what only the Owner can decide, which Home has under "Needs you".
- `extra/` has extra time and the choice after work on a paid holiday. The server finds the minutes, and a confirmation counts
  only while they are the same: every save sends the minutes that were on screen (`found`), and another number is refused in
  its line. Many lines at once are confirmed with all of their minutes; less needs a reason, one line at a time.
  `extra/ExtraWindow.tsx` opens the windows for Approvals and for the panel of a day, and `extra/extra-text.ts` has every
  word. A choice is never changed: it is taken back and entered again. The days that can be given off come from the server.
  Payroll does not read any of this yet, and the windows say so (`PAY_NOTE`): take that sentence out once it does.
- `reports/` has the attendance, late and absent reports. The server counts and sends all people at once; the page searches,
  sorts and cuts into pages. The server also makes the files, and writes each one to the audit log. Its words are in
  `modules/attendance/report-file.ts`, those of the page in `attendance/day-text.ts`: change both together. So too the
  search, which a file has to follow (`isSearched` on both sides).
- `notice/` is the page "Privacy notice". The draft carries a version: the server refuses to save or publish one that
  somebody else has changed in the meantime. "Read" is what a person said, and no page may call it consent.
- `ui/` has the design's parts: buttons, fields, tables, dialogs, badges, icons.
- `theme.css` has the colours and corners as Tailwind tokens (`bg-hr-accent`). `hr.css` has the text styles
  (`hr-title-1`) and the frames of the fields (`hr-field`), and loads only with the HR pages: the site's main stylesheet
  has a size limit. Anything long that only HR uses belongs there too.
- `months/` closes a month. The server makes the list of what is open with the functions of Approvals, so both agree, and keeps a copy
  of each day. A day whose month is closed comes with `locked` and shows as it was then. The page asks the settings whether the
  company closes its months: `CLOSE_FROM` is there only then.
- `permission/` is time off inside a shift. It stands with the tabs of leave, and asks no address of its own whether it is switched
  on: the server sends the setting `PERMISSION_LIMITS` only then. The server counts what a permission takes, and the page shows it
  before anything is saved.
- `data/dates.ts` has the dates, times and amounts in words.
- `setup/` is the Setup list, `/hr/setup`: what is entered, and what is still missing. Nothing is ticked on it: the server
  works it out each time somebody opens it, and sends the sentence and the page of each line. `setup/setup-text.ts` has the
  title of each line; one it does not know shows with the sentence of the server.

## Connect the next part

1. Build it on the server, with its rights and its rules.
2. Write its hook in `@/hooks`, and let the page call that hook.
3. Add its route to `HrApp.tsx` with the right it needs, and its line to `NAV` in `HrLayout.tsx`.

## Good to know

- An answer about days or check-ins has a line for each. 200 does not mean that it was done: look at `ok`.
- The photo of a check-in is asked for only when somebody presses "View", because the server records each time. It lives in
  `attendance/ViewPhoto.tsx` alone: never in the query cache, not even as a mutation, and never in the browser's storage.
- Saving something the result of a day is made of (shift, holiday, roster, leave, way of checking in, staff record) has to read
  `['attendance']` again. Leave is counted again with the roster, the holidays and the staff record, so those read `['hr-leave']` again too.
- In the light theme only, as designed. On narrow windows tables scroll inside their card.
- The design uses Inter. The module asks for it and falls back to the site's font; no font files are added.
- Paying a run records a reference and a date. It does not move money.
