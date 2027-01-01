# HR in the phone app

What the Owner and HR do at `/hr` on the website, in the words of the website. Rules stand in `src/lib/hr` (pure, each with
its test), requests in `src/hooks/use-hr-*.ts`, what is drawn here, and the pages in `app/(app)/hr`.

## Rules for every page

- What somebody may do comes from `useHrRights()` (`hooks/use-hr-access`), never from `lib/permissions`. The server decides;
  the page only leaves out what it would refuse.
- "Today" is `companyToday()` (`lib/hr/clock`), not the day of the phone. Days are `YYYY-MM-DD`, months `YYYY-MM`.
- Nothing about staff is written to the phone. Every query key starts with a name from `lib/hr/hr-keys`, so that one call takes
  all of it out of the memory. Nothing typed is kept either: no `use-form-draft` and no `use-save-once` here. Every request goes
  through `api` (`api/client`), which asks that its answer is not kept by the phone's network client.
- What was opened with a code is in one component only. It goes when another page comes in front (`useFocusEffect`), and when the app
  goes to the background or locks (`useForgetOutOfSight`, `hooks/use-out-of-sight`). An answer that comes later than that is not shown.
- Nothing is kept to be sent later. Requests go through `useHrSender`, or stop with `NotSentError` while there is no signal.
- Show the sentence of the server for a refusal. Where it answers line by line, show what became of each line.

## The pieces

| For | Use |
|---|---|
| A step that needs the 6-digit code | Nothing: send the request. `HrCodeWindow` stands once in `app/(app)/_layout`, asks for the code while a page of HR is in front, and the same request goes on. After "Cancel" the page gets a refusal with the code `HR_CODE_REQUIRED` and a sentence to show. "Confirm it's you" comes before it where the server asks for both |
| Sending a change | `useHrSender(changed)` (`hooks/use-hr-answers`): `send(about, { method, path, body, preview, timeoutMs })`. `changed` are the keys that are read again after it |
| A form | `useHrForm` (`hooks/use-hr-form`) with `HrFormPage` or `HrFormSheet` (`HrForm`) |
| A window with one question and a reason | `HrActionSheet`, or `HrSheet` with `useHrWindow` |
| Fields | `HrFields`: `HrTextField`, `HrReasonField`, `HrMoneyField`, `HrDateField`, `HrTimeField`, `HrYesNoField`, `HrChoiceField` (the choice cards of the website). A long list: `components/SelectField` |
| One person, or many | `HrPersonField`, `HrPeopleField` (`HrPeople`) |
| A shop | `HrShopField` in a form, `HrShopFilter` over a list. `area="attendance"` for attendance, leave and the roster, `area="employees"` for staff records and their reports |
| A page about one month or one day | `HrMonthField`, `HrDayStepper`, and `HrStepper` for anything else, such as a week (`HrSteppers`) |
| A list | `usePagedList` with `HrList`, `part={JSON.stringify(asked)}`. The search and the filters stand in the address: `useHrAddress` (`hooks/use-hr-address`). Never give `HrList` itself a `key` of the filters: the keyboard would close at every search |
| A wide table of the website | `HrFoldedRow` (`HrList`): the column that matters most, and the others after a tap |
| What can be done with chosen rows | `HrListBar` (`HrList`) |
| A list as a file | `useHrExport().exportList` (`hooks/use-hr-export`). The server writes it down before there is a file |
| A file of the server | `useHrFiles()` (`hooks/use-hr-files`) with `fetchHrFile` (`lib/hr/fetch-file`). `open` gives a picture back, for `HrPictureSheet` (`HrPicture`). It reads nothing again: where the server records the file, invalidate `hrKeys.histories` after it |
| A scan for the server | `useHrScan(form.field('file'))` (`hooks/use-hr-scan`) with `HrScanField` (`HrFileField`), sent with `await formWith(file, fields)` and `UPLOAD_MS` (`lib/hr/pick-file`) |
| A list from Excel | `useHrImport` (`hooks/use-hr-import`) with `HrFileBox` and `HrImportProblems` |
| How something stands | `HrStatus` with a name from `lib/hr/status-words`, which has every one of the website |

Staff records:

| For | Use |
|---|---|
| A page about one person | `HrEmployeePage` with `HrEmployeeHead` (`HrEmployeePage`): it reads `id` from the address, loads the record and scrolls. The bar on top says what the page is (the title in `_layout`), and the head below it who it is about. Its addresses: `employeePage`, `employeeFormPage` and `loginPage` (`lib/hr/hr-pages`), and `employeePath` for one of its tabs |
| What somebody may see and do in a record | `recordRights` (`lib/hr/employee-record`): the own record, hidden pay, and who may edit |
| Leave of one person, how they check in, their face check, and their answer to the privacy notice | `HrEmployeeLeave`, `HrCheckInWay`, `HrFaceCheck` (each `{ employeeId, name }`) and `HrNoticeAnswer`. They ask for their own rights and have no scrolling of their own |
| What a change brings, before it is saved | `HrWhatHappens` |
| A number that is saved encrypted | `HrHiddenNumber` to show it, `HrNumberField` to type another one |
| After a change of a record, a job or a login | `useHrSender(STAFF_CHANGED)` (`hooks/use-hr-employees`): names, shops and days of the staff stand in nearly every list |
| The papers of one person | `HrDocuments` with `HrDocumentSheets`. A key goes with a new one (`requestKeyFor`, `lib/request-key`): anything else in the window needs another key, as the server gives back what it has for one that it knows |
| Who sees the pay of one person | `HrPayHidden`, for the Owner, on the record |

Settings:

| For | Use |
|---|---|
| A page of the settings | `HrSettingsPage` with its `tab` (`settingsTabs`, `lib/hr/company-settings`): it has the chips, and says when the company has no settings |
| Settings with what they are, what comes and what they were | `HrSettingCards` with their `keys`. What each is about and how it is changed are one line each in `lib/hr/setting-forms`. Those of the company stand in `lib/hr/company-settings`, and the contact person has a window of its own (`HrContactSheet`) |
| Who works for HR and who sees salaries | `HrRoles`; what the Owner can do about somebody is worked out in `personView` (`lib/hr/role-text`) |
| Whether the Owner has the page of the roles | `useNeedsRolesPage()` (`hooks/use-hr-roles`) |

Attendance:

| For | Use |
|---|---|
| A page of attendance | `HrAttendanceOnly` around it: the Owner and HR, once the company has attendance. With `forReaders`, as the pages of the roster have it, whoever may see staff records |
| The first day that can still be changed | `useHrFirstDay()` (`hooks/use-hr-attendance`) as the `min` of a date: that of last month, or of an older month that waits to be closed |
| Everybody on one day, or a month | `useHrAttendanceDay`, `useHrAttendanceMonth` (`hooks/use-hr-attendance`). With `employeeId` the month has one person |
| A list that the server sends all at once | `useWholeList` (`hooks/use-whole-list`), which makes of it what `HrList` and `HrHeadedList` show |
| A list page by page whose rows are changed on the page itself | `useChangingList` around `usePagedList` (`hooks/use-changing-list`): the next page waits for the refresh after a change |
| A photo of the staff in a window | `<HrNoScreenshots />` stands on the page or the card that opens it: a window has what the page has at that moment |
| The day, the month or the week of a person, and a report | `dayPage`, `monthPage`, `rosterPage`, `reportPage` (`lib/hr/hr-pages`). The last two search for the person and have their id in the address too, as a name or a number can find others |
| Times or a result by hand | `HrCorrectSheet` for one day, `HrEnterByHandSheet` with the person and the day to choose, `HrCorrectManySheet` for many days |
| How a person checks in, on their page | `<HrCheckInWay employeeId name />`. It asks for its own rights and shows nothing without attendance |
| The face check of a person, on their page | `<HrFaceCheck employeeId name />`. The same, and nothing while the company has no face check |
| What a new line does to the others, such as of a shift or a way of checking in | `otherLinesText` (`lib/hr/roster-text`) |
| A page of the roster | `HrRosterTabs` on top of it, `useHrMayPlan()` (`hooks/use-hr-roster`) for what somebody can change there, and `useHrRosterWeek`, `useHrShifts`, `useHrHolidays` (`hooks/use-hr-roster`). What is read again after a change: `ROSTER_CHANGES`, and `SETUP_CHANGES` for shifts, holidays and shops |
| Giving shifts to one person or many | `HrAssignSheet` with what it starts from: `startEmpty`, `startUsual`, `startDay` (`lib/hr/assign-form`) |
| A reason that is asked for only when a day is over | `useHrReasonAsked` (`hooks/use-hr-reason`) around what is sent: the server can have the next day already |
| A report about a period | `HrReportList`, a line in `REPORTS` (`lib/hr/report-text`) and its columns to sort by. The website has the reports about pay as tabs beside these: their chips belong into `app/(app)/hr/reports` |
| The shop of a list | `useHrShopText` (`hooks/use-hr-setup`) says which one, in the line above the rows, and `HrShopSheet` changes it. What stands above the rows does not scroll, so a search, one stepper or chips and that line are enough on a small phone |
| Sorting a list that is there as a whole | `sortRows` (`lib/hr/sort-rows`) |
| What one does on a page, in the bar on top | `HrTopButton`, which is only an icon with large text |

### Leave, month close and the privacy notice

- A page stands inside `HrLeaveSwitch` (the company has leave, and the person may see it) or `HrLeaveStarted` (leave also has a
  first day, which it hands on), and one about permission also inside `HrPermissionOnly`. The lists have `HrLeaveTabs` on top.
- A page about the privacy notice stands inside `HrNoticeOnly`. Everywhere else `useHrNoticeOn` (`hooks/use-hr-notice`) says whether the
  company has it, and `HrNoticeAnswers` and `HrPaperSheet` show the answer of a person and take a signature. Month close is there once the company has the setting `CLOSE_FROM`.
- The way to a month that is closed: `openHrAddress('/hr/month-close?month=…')` (`lib/hr/open-page`).
- `HrEmployeeLeave` is the leave of one person for the page of an employee. It stands inside the scrolling of that page and has no
  list that scrolls by itself. It opens a window with fields: `onWindow` says when, for the `resetKey` of a page with a button at its
  foot.
- What is read again after a change: `LEAVE_CHANGES` and `PERMISSION_CHANGES` (`lib/hr/leave-requests`), for `useHrSender`.
- `leave-words.test.ts`, `month-words.test.ts` and `notice-words.test.ts` hold the words to those of the website.

Pieces that came with it, for other pages too:

| For | Use |
|---|---|
| A row that opens its page | `HrOpenCard` |
| Any number of a few things, such as days | `HrCheckList` |
| What a change would take, before it is saved | In a window: `HrFormSheet` with `endIsNew`, as `HrNewDatesSheet` (`HrLeaveChangeSheets`) does. From a page: a window over the form with the button that saves, as in `leave-record` |
| Cancelling something that has a version | `HrCancelSheet` |
| A list whose pages have numbers, beside sums of all of it | `useHrNumbered` (`hooks/use-hr-numbered`): `usePagedList` reads neither |
| A list below what can be done with all of it, such as a month | `HrHeadedList`: its head stays while the rows load, are empty or fail. The `header` of `HrList` is there only above rows: what is wanted without any goes among its children too, when `list.view` is `empty` |
| Settings with their window | `<HrSettingCards keys={…} />`. Another setting is a line in both tables of `lib/hr/setting-forms` |
| What follows, with a reason or without one | `HrReasonSheet`. Unlike `HrActionSheet` it says after a lost answer that the button can be pressed again |

### A form

```tsx
const sender = useHrSender([hrKeys.employees, hrKeys.histories]);
const form = useHrForm({ start: formOf(employee), isTakenOnce: true, read: async () => formOf(await readEmployee(id)) });

async function save() {
  const done = await form.submit(problemsOf(form.values), async () => {
    const sent = await sender.send([id], { method: 'PATCH', path: `/employees/${id}`, body: { ...form.typed, version: form.values.version } });
    if (!sent) return STILL_SENDING;
  });
  if (!done) return;
  showToast('Employee updated');
  form.leave(() => router.back());
}

<HrFormPage form={form} label="Save" onSave={() => void save()}>
  <HrTextField label="Full name" {...form.field('fullName')} />
  <HrDateField label="Joining day" max={companyToday()} {...form.field('joiningDate')} />
</HrFormPage>
```

- Put the version of the record among the values: after "Reload" it is the new one, and what was typed stays.
- `isTakenOnce` is true only when the request has a version, or a key from `lib/request-key` that is kept in a `useRef`. Without
  either the person is asked before the same thing is sent again after a lost answer.
- After a save call `form.leave(…)`, or the page asks about unsaved changes. In a window `HrFormSheet` asks when it is closed;
  after a save call `onClose` itself. The component that calls `useHrForm` and shows `HrFormSheet` is there only while the window
  is open, so that the next one starts anew.
- `send` gives null when something about the same thing is under way already, and has sent nothing: say `STILL_SENDING`
  (`lib/hr/save-problem`).
- Keep what a window needs in the component that opens `HrSheet`, not inside it: a sheet is put away while the app is locked or
  "Confirm it's you" is open, and what stands inside it starts anew.
- A page with its own button at the foot (`Screen` with `footer`) that opens a window with a field passes `resetKey`, as `HrDay`
  does. `HrFormPage` does it by itself.

## A new page

1. **Route:** a file in `app/(app)/hr`, and its title in `app/(app)/hr/_layout.tsx`. `HrGate` and the route gate (`lib/route-gates`,
   by the first part of the address) cover everything below `/hr`.
2. **Link:** a line in `PAGES` of `lib/hr/hr-links`, from the address on the website to the one here. Then the cards of HR home,
   the setup list and the notices open it. Take its address out of the list "stay with the website" in `hr-links.test.ts`, and add
   it above. An address takes only values that the page knows.
3. **Menu:** a line in the app `hr` of `lib/apps/manifest` with `module: 'employees'`, its right and `phoneSwitch: 'hr'`; `webId` only when
   the website has it in its own page list. What else it hangs on is a line in `RULES` of `lib/hr/hr-menu`, as in the website's
   `HrLayout`. Add its name in `hr-menu.test.ts`.
4. **Keys:** below the right name in `lib/hr/hr-keys`, and into the list of `hr-data.test.ts`.
5. **Rights:** ask `useHrRights()` in the page too, as a link can open it. Say whom the page is for in the words of the website, and
   say it when the company does not have this part (`isSwitchedOff`).
6. **Screenshots:** `<HrNoScreenshots />` on a page with pay, bank or ID numbers, a code, or photos of the staff.
7. **Words:** port the texts and rules of the website's `features/hr` into `lib/hr` under the same names, and hold them to the website's
   source with a test, as in `history-words.test.ts`, `code-form.test.ts` and `status-words.test.ts`.
