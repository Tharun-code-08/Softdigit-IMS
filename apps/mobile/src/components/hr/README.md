# HR in the phone app

What the Owner and HR do at `/hr` on the website, in the words of the website. Rules stand in `src/lib/hr` (pure, each with
its test), requests in `src/hooks/use-hr-*.ts`, what is drawn here, and the pages in `app/(app)/hr`.

## Rules for every page

- What somebody may do comes from `useHrRights()` (`hooks/use-hr-access`), never from `lib/permissions`. The server decides;
  the page only leaves out what it would refuse.
- "Today" is `companyToday()` (`lib/hr/clock`), not the day of the phone. Days are `YYYY-MM-DD`, months `YYYY-MM`.
- Nothing about staff is written to the phone, but for a file that somebody shares, opens or saves (`lib/hr/share-file`). Every query key starts with a name from `lib/hr/hr-keys`, so that one call takes
  all of it out of the memory. Nothing typed is kept either: no `use-form-draft`, `use-save-once`, `use-create-form` or `use-edit-form` here
  (`lib/kit/kit-imports.test.ts` looks that it stays so). Every request goes through `api` (`api/client`), which asks that its answer is not kept by the phone's network client.
- What was opened with a code is in one component only. It goes when another page comes in front (`useFocusEffect`), and when the app
  goes to the background or locks (`useForgetOutOfSight`, `hooks/use-out-of-sight`). An answer that comes later than that is not shown.
- Nothing is kept to be sent later. Requests go through `useHrSender`, or stop with `NotSentError` while there is no signal.
- Show the sentence of the server for a refusal. Where it answers line by line, show what became of each line.

## The pieces

What is not about staff belongs to the whole app and stands in `components/kit`, `lib/kit` and a few hooks: see the README there.
HR uses it under its own names (`HrSheet`, `HrFields`, `HrList`, `HrHeadedList`, `HrFold`, `HrOpenCard`, `HrSteppers`, `HrTopButton`, most of
`HrParts`; `useHrAddress`; `lib/hr/clock`, `dates`, `form-values`, `money-field`, `sort-rows`, `address`, `state-names`). A change of one of them
is a change for every page of the app, and is made there.

| For | Use |
|---|---|
| A step that needs the 6-digit code | Nothing: send the request. `HrCodeWindow` stands once in `app/(app)/_layout`, asks for the code while a page of HR is in front, and the same request goes on. After "Cancel" the page gets a refusal with the code `HR_CODE_REQUIRED` and a sentence to show. "Confirm it's you" comes before it where the server asks for both |
| Sending a change | `useHrSender(changed)` (`hooks/use-hr-answers`): `send(about, { method, path, body, preview, timeoutMs })`. `changed` are the keys that are read again after it |
| A form | `useHrForm` (`hooks/use-hr-form`), which also asks before what was typed is lost, and after a lost answer does not say that it is not saved. With `HrFormPage` or `HrFormSheet` (`HrForm`), and with `HrFormArea` on a page that has its `Screen` already, such as below the gate of payroll, or that has more than one button |
| A window with one question and a reason | `HrActionSheet`, or `HrSheet` with `useHrWindow` |
| Fields | `HrFields`: `HrTextField`, `HrReasonField`, `HrMoneyField`, `HrDateField`, `HrTimeField`, `HrYesNoField`, `HrChoiceField` (the choice cards of the website). A long list: `components/SelectField` |
| One person, or many | `HrPersonField`, `HrPeopleField` (`HrPeople`) |
| A shop | `HrShopField` in a form, `HrShopFilter` over a list. `area="attendance"` for attendance, leave and the roster, `area="employees"` for staff records and their reports |
| A page about one month or one day | `HrMonthField`, `HrDayStepper`, and `HrStepper` for anything else, such as a week (`HrSteppers`) |
| A list | `usePagedList` with `HrList`, `part={JSON.stringify(asked)}`. The search and the filters stand in the address: `useHrAddress` (`hooks/use-hr-address`). Never give `HrList` itself a `key` of the filters: the keyboard would close at every search |
| A wide table of the website | `HrFoldedRow` (`HrList`): the column that matters most, and the others after a tap |
| What can be done with chosen rows | `HrListBar` (`HrList`) |
| A list as a file | `useHrExport().exportList` (`hooks/use-hr-export`). The server writes it down before there is a file |
| A file of the server | `useHrFiles()` (`hooks/use-hr-files`) with `fetchHrFile` (`lib/hr/fetch-file`), which takes a name for when that of the server cannot be read (`otherwise`). `open` gives a picture back, for `HrPictureSheet` (`HrPicture`). It reads nothing again: where the server records the file, invalidate `hrKeys.histories` after it. `save` puts it into a folder of the phone, where it stays: only for a file that is uploaded with this phone, with `SAVE_WORDS.about` (`lib/hr/pay-file-text`) beside the button |
| A scan for the server | `useHrScan(form.field('file'))` (`hooks/use-hr-scan`) with `HrScanField` (`HrFileField`), sent with `await formWith(file, fields)` and `UPLOAD_MS` (`lib/hr/pick-file`). The code for files is that of the whole app (`lib/files`), with the limits and the folder of HR |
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
| A report about a period | `HrReportList`, a line in `REPORTS` (`lib/hr/report-text`) and its columns to sort by. The website has the reports about pay as tabs beside these. They have a page of their own here, `pay-report`, and `app/(app)/hr/reports` gets their chips, which lead to it |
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
| A list below what can be done with all of it, such as a month | `HrHeadedList`: its head stays while the rows load, are empty or fail. The `header` of `HrList` is there only above rows: what is wanted without any goes among its children too, when `list.view` is `empty`. `onPull` for what a page has in no query |
| Settings with their window | `<HrSettingCards keys={…} />`. Another setting is a line in both tables of `lib/hr/setting-forms` |
| What follows, with a reason or without one | `HrReasonSheet`. Unlike `HrActionSheet` it says after a lost answer that the button can be pressed again |

### Payroll

Built in three parts side by side: the **runs**, the **pay** of people, and the **setup** with the dues and the reports. What more than one
of them needs is there already:

| For | Use |
|---|---|
| A page of payroll | `HrPayrollGate page="…"` inside its `Screen`: whom it is for, loading and failure, no screenshots, and the tabs over it. It hands on `setup`, which is null without the new payroll and while that is switched off. `HrNewPayroll` for a page that only the new payroll has, and `HrPayrollStarted` once it has its first month. Every page has its line in `PAY_PAGES` (`lib/hr/payroll-pages`). `hasTabs={false}` on a page behind the one with the tabs |
| What stands on it when it is no list | `HrPayScroll`. A list is `HrList` or `HrHeadedList`, as everywhere, with `useWholeList` |
| What somebody may do | `usePayRights()` (`hooks/use-hr-payroll`): `sees`, `changes`, `takesFiles`, `isOwner`, `isOwnerOrHr`, `readOnly`, `isOwn(employeeId)`, and `of(employee)` for the pay of one person. Where an answer has `mayChange`, `mayDecide`, `canChange` or the `actions` of a run, that counts |
| Setup, runs, pay parts, covers, changes that wait | `usePaySetup(month)`, `useHrRuns('MONTHLY' \| 'ALL')`, `usePayParts()`, `useCovers()`, `usePayChanges()`, `useChangesWait()` (`hooks/use-hr-payroll`). Another question gets a hook in a file of its part, such as `hooks/use-hr-pay-dues.ts` |
| Keys, and what is read again | `hrKeys.pay…` has one for every answer of payroll. `useHrSender(PAYROLL_CHANGES)` after a step of a run, an advance or a due, `PAY_CHANGES` after a change of what one person is paid or where it goes, and `PAY_SETUP_CHANGES` after a step on Pay setup (`lib/hr/hr-keys`). Pay and the change history leave the memory a minute after their last page. The staff record, which has the basic pay, stays five minutes, and HR home as long as HR is open |
| Types of the answers | `lib/hr/pay-types`, as far as two parts read them |
| Amounts | Text, as the server sends them: `rupees` to show one (`lib/hr/payroll-format`), `paise` to compare and `sumOf` to add up (`lib/hr/amounts`), never `Number(a) + Number(b)` |
| A field for an amount | `HrMoneyField` (`HrFields`), with `wrongAmount(typed)` before and `sentAmount(typed)` in what is sent (`lib/hr/amounts`) |
| A month | `HrMonthField` to go from one to the next, `HrMonthChoice` (`HrPayFields`) for one of a few |
| The month that a page is about before the start | `useAskedMonth(setup.firstMonth)`: `months` to choose from, `asked` for the server, `setMonth`. It stands in the address as `month` |
| From which account of the books something was paid | `useHrMoneyAccount({ how, date, isNeeded })` (`hooks/use-hr-money-account`) with `HrMoneyAccountField` (`HrPayFields`). It also hands on `startsOn`, the first day of the books. `how: 'ANY'` where nobody says how. What else has to be confirmed about the books stands with the page |
| A change that waits for the Owner | `<HrWaitsNote what="amount" />` in the window before it is saved, and `HrChangeList` for what waits or was refused. After a save `isWaiting(answer)` (`lib/hr/pay-types`) with `CHANGE_WORDS.sent` (`lib/hr/change-words`) in place of what was done |
| A name with its amount, a line of a payslip, totals | `HrAmountRow`, `HrAmountLine`, `HrTotals` (`HrAmounts`) |
| Names and states of a run | `titleOfRun`, `runInWords`, `runStatus`, `runMarks`, `isLateRun` (`lib/hr/payroll-format`). A run of the server gets its `month` with `withMonth` |
| Words of pay | `salary-text` (PF, ESI, what a line pays), `pay-part-text` (kinds of parts), `payslip-text`, `change-words`, `inOwnersRunText` for those whose pay only the Owner sees |
| Payslips of a person, and their files | `useEmployeePayslips`, `usePayslipFiles` (`hooks/use-hr-payslips`) with `HrPayslipButtons`, and `HrEmailPayslipSheet` |
| Going back from a page that is over, such as a run that was deleted | `returnToHrAddress(to)`, and `replaceHrAddress(to)` for a page beside the one in front (`lib/hr/open-page`) |
| Something that the server adds each time it is sent | After a lost answer the same must not be there twice. Which way is for what stands below, under "A try without an answer" |

Registers and dues, and the reports about pay:

| For | Use |
|---|---|
| What the company owes to the state | `useHrDues(isInFront)` and `readDue(id)` (`hooks/use-hr-pay-dues`), the words in `lib/hr/due-text`, and what is typed and sent in `lib/hr/due-form`. The server has the dues only all together, so a page about one finds it in the list |
| A window that goes by what the page has loaded and has no version | `useReadSinceOpen(query)` (`hooks/use-hr-pay-dues`): it reads again when the window opens, and the button waits for `isFresh`. The yes to a run has it too, and the page that gives an advance |
| A payment that must not be entered twice | `paymentToSend` and `enteredSince` (`lib/hr/due-form`). While an answer is missing, whatever is typed keeps its key, so that the server takes only one of the two. The page keeps the last one, not the window |
| A file of payroll | `useHrPayFile()` (`hooks/use-hr-pay-file`) with `shareFile`, `openFile` and `saveFile`: each answers why the file is not where it was to go, so that a window stays open and says it, or the page does. The server writes a file down before it sends it, so the words in `lib/hr/pay-file-text` tell apart what was not made, what may have been and what was made and not handed on. `HrPayFileSheet` is the whole window for a list or a report as Excel or CSV |
| What is wrong with a file for the portal | `HrFindings`. A line about a person opens the staff record: the PF number stands there, and not with the documents as on the website |
| A report about pay | `HrPayReportList` with a line in `PAY_REPORTS` (`lib/hr/pay-report-text`). `app/(app)/hr/reports` has the chips that lead to them |

Pay setup, the pay parts and the opening totals:

| For | Use |
|---|---|
| Anything on Pay setup | One `useHrSender(PAY_SETUP_CHANGES)` of the page with the name `'setup'`: the setup, its places, shops and accounts have one version, so every button that opens a window waits for `sender.busy`. What the page reads stands in `hooks/use-hr-pay-setup` |
| Points that are still open, such as in a refusal | `HrOpenPoints`: a link of the server opens its page, `onHere` leads to a part of the same page (`placeOf`, `lib/hr/pay-setup-form`), and in a window `onLeave` closes it first. `HrPayScroll` takes a `scroller` for that |
| A setting of payroll | `lib/hr/pay-settings`. Two kinds of `SettingForm` came with it: `MONTH` counts from the salary of a month, and `TODAY` always from today. `<HrSettingCards mayChange={…} />` where another right than that to the staff decides |
| The parts that pay can have | `lib/hr/part-form` and `HrPartSheets`. They have no version: `isOtherPart` says when one was changed since the window opened |
| Opening totals | `lib/hr/totals-form`, `useOpeningTotals` (`hooks/use-hr-pay-opening`) and `HrTotalsSheet`. Without `tellsAll` no page says that everybody has them, and without `tellsCovers` none that nothing is missing |
| The bank from which salaries are paid | `HrBankConnection`: only for the Owner, and nothing where the server does not have it. The number of the account is only typed, never shown. It has no version: `isOtherConnection` says when it was changed since the window opened |

- "Nothing is due yet" is said to the Owner alone. Nobody else hears of what only the Owner's own run brings.
- `pay-dues` also takes `state` in its address, for its own filter.

The pages, with the file in `app/(app)/hr` and the helper for a link (`lib/hr/hr-pages`, and `runPath` in `payroll-format`):

| Part | File | Asked for | Link |
|---|---|---|---|
| Runs | `payroll` | `show` (`RUN_SHOWS`) | `PAYROLL_PATH` |
| | `payroll-run` | `id` (a month, or the id of a run), `part` (`RUN_PARTS`), and for the part Inputs `of` (the month, where a run pays several), `person` (then it is the page of what is typed for them) and `search` | `runPath`, `runPartPath`, and `inputsPage` from the list itself |
| | `payslip` | `run` (as `id` above), `person` (or the id of the payslip, where somebody has more than one in the run) | `payslipPath` |
| | `payroll-leaver` | `person`, or nobody yet | `leaverRunPath` |
| | `payroll-extra` | Nothing: only the list of the runs opens it, as the website has a window there | `extraRunPage` |
| | `payroll-trial` | `month` | `trialPath` |
| Pay | `employee-salary` | `id`, `month`. Without the new payroll it has the pay lines of the website's Pay structures | `salaryPath` |
| | `employee-payslips` | `id` | `payslipsPath` |
| | `employee-bank` | `id` | `bankPath` |
| | `pay-structures` | Only without the new payroll: a person to choose, who opens `employee-salary` | `/hr/payroll/structures` |
| | `pay-covers` | `month`, `show=open` | `coversPath` |
| | `pay-changes` | | `CHANGES_PATH` |
| | `pay-advances` | `show=all` | `ADVANCES_PATH` |
| | `pay-advance` | `id` | `advancePath` |
| Setup | `pay-dues` | `kind` | `DUES_PATH` |
| | `pay-due` | `id`, such as `PF-2027-01` | `duePath` |
| | `pay-report` | `report` (`PayReport`), `from`, `to` (months), `shop`, `search` | `payReportPath` |
| | `pay-parts` | | `PAY_PARTS_PATH` |
| | `pay-setup` | `month` | `paySetupPath` |
| | `pay-opening` | `month`, `show=missing` | `openingPath` |
| | `pay-opening-import` | `month` | `openingImportPath` |

- Those helpers give the address of the website. Open it with `openHrAddress`, or give it to `HrRow`. Links of the server, such as of a
  finding, go the same way: only such a link can name a page that this app does not know, and it opens on the website then. Never
  `router.push` to a page of another part.
- A page about the pay of one person stands in `HrEmployeePage needs="payroll:read"` and not in the gate. Without the right to the staff
  records it says so, as the server does not say then whom the page is about. It asks `usePayRights().of(employee)`
  and `usePaySetup()`, has `<HrNoScreenshots />` of its own, and says `PAY_HIDDEN_NOTE` (`lib/hr/employee-record`) also after a refusal with
  the code `PAY_HIDDEN`: then the pay was hidden while the page was open, and what was loaded before must not stay on the screen.
- `employee-bank` is also for somebody who sees bank details and no pay, and the other way round. So it keeps the usual `needs` of
  `HrEmployeePage` and shows what `of(employee)` allows: `seesAccounts` for the bank details, `sees` for the pay. It refuses only when
  neither is true.
- While the new payroll is switched off, an approved run of it can still be paid: the page of a run stands in `HrPayrollGate` and goes by the
  `method` and the `actions` of the run, not by `setup`.
- What a page says in the words of the website is held to its source in `payroll-words.test.ts`, or in a test of the part.
- The windows of the website that are pages here and have no address there, such as giving an advance or starting an extra run, belong to
  one part alone. Their names begin like the others (`payroll-extra`, `pay-advance-give`), and only their own part opens them.

The runs, for whoever goes on with them:

| For | Use |
|---|---|
| A run by its address, for a page about it | `HrRunLoaded` inside `HrPayrollGate page="run"`: it hands on the run and `isFresh`, which is false while the newest version could not be read. No step goes by an old one |
| Which payroll made it | `isFullRun(run)` (`lib/hr/run-types`, with every type of a run, its payslips, its check and its payments): `HrFullRun` is the page of the new payroll, `HrOldRun` that of the one before |
| What somebody may do with it | `may(run, 'approve', usePayRights().changes)` (`lib/hr/run-view`): the `actions` of the server, and none once the plan has ended |
| A step of it | A function in `lib/hr/run-requests`, sent with the one `useHrSender(PAYROLL_CHANGES)` of the page as `send([run.id], …)`. So nothing else can be sent about the run until it is read again. What came of it goes to `HrStepNotice` over the page (`stepProblem`), because the window closes: it never says that something was refused when it may have gone through |
| A window of a step | It keeps what it was opened with and sends that back (`HrRunSheets`). The page closes it for good when the server no longer offers the step. Before the yes the run is read once more: when something changed since the review, that is said and has to be ticked |
| The check and the run together | `useRunCheck` (`hooks/use-hr-pay-runs`): `isReady` only while both are about the same payslips and the same review. The ticks stand in `lib/hr/run-ticks`, as hashes and in the memory only |
| What a line of a payslip comes from | `noteOfLine`, and `companyRows` for what the company pays (`lib/hr/line-text`) |
| Starting the run of a month | `useStartMonth` (`hooks/use-hr-run-start`) in `HrStartRunSheet` and `HrOwnRunButton` (`HrRunStart`). The run opens by its id (`runByIdPath`): a month is looked up in the list, which does not have it yet |
| Starting a leaver or an extra run | `useStartOther` (`hooks/use-hr-run-start`) around a form (`HrOtherRuns`), with the rules in `lib/hr/run-start` |
| Calculating a draft, or building its payslips | `hasToCalculate` (`lib/hr/run-view`) says whether that comes first. Then its button stands at the foot of every part, in place of any other step, and what it did stands over the run (`builtNotice`) |
| What is typed for a month | `useRunInputs` (`hooks/use-hr-pay-inputs`): the run's own month, and the one that is shown of a run that pays several. Types in `lib/hr/input-types`, words in `input-text`, the numbers of a person in `number-form`, an amount in `amount-form`, unused leave in `leave-pay-form`. No window that adds something opens while the list is not `isFresh`: a window that is opened anew sends another key, so what is there already after a lost answer could be added twice. The page of one person (`HrPersonInputs`) has what is typed for a leaver or an extra run itself over the month (`HrRunInputsCard`), as the links of the server about both lead there |
| Several numbers that the server takes one by one | `useSaveInTurn` (`hooks/use-hr-pay-inputs`) with `saveInTurn` (`lib/hr/save-in-turn`): in turn, with a key each, and the first that does not go through stops the others. After a lost answer, or when somebody else was faster, what is stored is read before anybody can go on. While nobody could read it, the problem has `mayBeSaved`, so that the form does not say that nothing is saved. The stored numbers are one of the values of the form, as a version would be |
| A month on trial | `HrTrial` with `lib/hr/trial-form`. What is typed and what comes out are in the memory of the page only: no query, no key. So nothing reads it again by itself: it is worked out again after a pull and when the page or the app comes back (`useOnReturn`, `hooks/use-on-return`), and goes after a refusal (`endsTrial`) |
| Paying from a connected bank | `useRunBank` (`hooks/use-hr-pay-runs`), `HrPayFromBankSheet` and `HrSettleSheet` (`HrBankPaySheets`), and `lib/hr/bank-pay`. Here money moves. The server offers it only to the Owner and only with a bank, and both windows close after a lost answer |
| Who is paid by it | `HrRunPayments`, the part Payments. `useRunPayments` (`hooks/use-hr-pay-runs`) has the list: `isCurrent` for a page whose buttons go by it, `isFresh` where nothing newer may be on its way. Its words and rules are `lib/hr/payment-text`, and what is sent `lib/hr/payment-requests`. A window closes when somebody in it is gone from the newest list, but for the one with a bank file that is made |
| The bank files that people stand in, before they leave one | `filesOf`, `isSaid` and `SAY_FIRST` (`lib/hr/payment-text`) with `HrNotPaidTicks` (`HrPaymentParts`). What is sent is `filesOf` itself once all of it is ticked, never the ticks: some can be about people who are not meant any more |
| A refusal about payments | `usePaymentRefusal` (`HrPaymentSheets`): the window closes only when the list was another one or the step may have gone through, and the sentence then stands over the page. After "Cancel" in the window for the code what was typed stays |
| A step that is answered with a file | `sender.around([run.id], () => fetchHrFile(…))`, as in `HrBankFileSheet`: nothing else can be sent about the run meanwhile. The server makes a bank file once and keeps no copy, so its bytes stay in the window until that is closed. This file and the one for PF can also be saved on the phone, as they are uploaded from there. What came of it is said in a window that stays open, as it lies over every message of `showToast` |
| From which account of the books a payment of a run left | `useHrRunMoney` (`hooks/use-hr-run-money`) with `HrRunMoneyField` (`HrPaymentParts`), around `useHrMoneyAccount` |
| Giving out payslips, and their PDFs | `HrReleaseCard` over the list and `HrSlipFile` on the page of one (`HrSlipRelease`), with `lib/hr/slip-release`. Ticked are people and not payslips, as the server gives out all those of a person together. Both stand still while the new payroll is switched off, unlike the payments |
| The salaries of a paid run as a file | `HrRunExport`, for both payrolls. This file and the one with all PDFs say in their name which run it is and whether it has pay that only the Owner sees (`markInName`, `lib/hr/payment-text`) |

- On the website the numbers of a person wait for "Reload" when somebody else has typed one meanwhile. Here they are read again at once, and what
  stands there now is said at the field, beside what is typed.
- A payment that a bank has is shown with what the bank says, and the list is read again every 15 seconds until it has answered.

#### A try without an answer

Each of these keeps the same thing from being there twice. They differ in what the person can have changed since:

| What is sent | Use | What something else than the last try is |
|---|---|---|
| Money that is added each time: an advance, money that came back, an amount for a month or a run, and a leaver or an extra run | `useSentTries` (`hooks/use-sent-tries`) | Another one, with a key of its own. While `hasLost` the person is asked first: `ANOTHER_ONE` (`lib/hr/lost-tries`), or `ANOTHER_RUN` (`lib/hr/run-start`) |
| A challan for a due | `paymentToSend` (`lib/hr/due-form`) | The same one put right: it keeps the key, and the server takes only one of the two |
| A number that takes the place of another one | `useSaveInTurn` with `keyRing` (`lib/hr/save-in-turn`) | The number that counts: what is stored is read before anybody goes on |
| What a person can have only once, such as a held salary | `requestKeyFor` (`lib/request-key`) in the window | Refused by the server |

- What a page knows of its last try goes with the page. So whoever gives an advance is also asked when the list has the same one already
  (`isListed`, `lib/hr/owed-steps`).

#### The pay of people

Built: `employee-salary`, `employee-payslips`, `employee-bank`, `pay-structures`, `pay-changes`, `pay-covers`, `pay-advances`, `pay-advance`,
and `pay-advance-give`, which the website has as a window and which only the list of advances opens. What other parts can use:

| For | Use |
|---|---|
| The pay, the pay lines and the accounts of one person | `useEmployeePay`, `usePayLines`, `useBankAccounts` (`hooks/use-hr-pay-people`), with the types in `lib/hr/employee-pay-types`. Ask `isHiddenNow(query.error)` (`lib/hr/pay-hidden`) before anything is drawn: after such a refusal the last answer is still there. On a page without the staff record, which says it too, `orPayHidden` makes an answer of it that stays |
| Setting and ending a part of pay, in both payrolls | `HrSetPaySheet` and `HrEndPaySheet` (`HrPaySheets`), by the rules of `lib/hr/pay-line-form`. Pay lines have no version and no key: after a lost answer the window looks at the lines of now before it sends anything again, and sends nothing else once an earlier try turns out to be saved (`savedOf`) |
| PF, ESI and the facts of a person | `HrCoverCard`, and `HrPfSheet`, `HrEsiSheet`, `HrFactsSheet` (`HrCoverSheets`, `lib/hr/cover-form`). `acceptRequest` takes many people; the server answers 200 also for those whom it left out |
| Professional tax of a person | `HrTaxCard` and `HrTaxSheet` (`HrTaxCard`), with its buttons and sentences in `lib/hr/tax-text` |
| One more look before a yes about pay, with nothing to type | `HrPayYesSheet`. It sends what the page showed when it opened, and its button stops once somebody else has changed it |
| An account or a UPI ID from a day on | `HrAccountSheet` and `HrTakeBackAccountSheet`. What came of a save is `accountSaved` (`lib/hr/account-text`): `waits` in that answer only says whether a change by this person would wait |
| The full account number | `HrHiddenNumber` with `check`, which throws the words to show when the number may belong to another account by now |
| PF, ESI and tax of everybody | `HrCovers`. What a row says, and accepting for many in steps with who was left out, is `lib/hr/cover-list` |
| Advances and what else is owed | `useAdvances`, `useOwedEntry`, `useAdvanceLimits` (`hooks/use-hr-pay-owed`), with the types in `lib/hr/owed-types`, the words in `owed-text`, and what can be done with one in `owed-steps`. What a run in review cuts counts as taken: `inReviewText` says what comes first then. Its page is `advancePath(id)` |
| Money that is written down with a key | `useSentTries` (`hooks/use-sent-tries`) in the page, not in the window: `send(content, (key) => sender.send(…), known)`. The same content keeps its key until it was answered, `isLost` says that exactly this got no answer, and `hasLost` that something may be stored: ask before something else is sent then (`ANOTHER_ONE`, `lib/hr/lost-tries`). `known` are the ids of what stands on the page: when a window opens and what got no answer has come since (`isStoredIn` with `knownOf`), the same once more is another one, and `settle` gives it a new key. `forget()` once something was taken back |

- Each window keeps what the page had when it opened, and stands in the page and not in the card that it came from: that one can be gone
  by the time of the answer. `outdatedText` (`lib/hr/pay-change-steps`) says when a change that waits cannot be decided any more.
- A refusal about a field that is out of sight, such as the last day of a mistake, is said with `HrOtherProblems` (`HrPaySheets`): the
  field has no room for it then.
- While an account waits for the Owner, the other pages about the pay of the person say so with `HrBankWaits` (`HrEmployeeBank`).
- Who sees the pay of a person stands on the record and on `employee-bank` (`HrPayHidden`), and the yes to the bank text of the privacy
  notice under Login and phones (`HrNoticeAnswer`). `employee-bank` leads to the second while the yes is missing.
- An entry of what is owed can go: its run was sent back, or the Owner has hidden the pay. Only the Owner still sees what stood there.
- After a lost answer nothing is accepted for many people again from the same window: those who were saved would come back as changed by
  somebody else. It closes, and the list that is read again says who is still open.
- The words are held to the website in `employee-pay-words.test.ts` and `owed-words.test.ts`.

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
   the setup list and the notices open it. Add it to `hr-links.test.ts`, which also looks that its file is there. An address takes only
   values that the page knows.
3. **Menu:** a line in the app `hr` of `lib/apps/manifest` with `module: 'employees'`, its right and `phoneSwitch: 'hr'`; `webId` only when
   the website has it in its own page list. What else it hangs on is a line in `RULES` of `lib/hr/hr-menu`, as in the website's
   `HrLayout`. Add its name in `hr-menu.test.ts`.
4. **Keys:** below the right name in `lib/hr/hr-keys`, and into the list of `hr-data.test.ts`.
5. **Rights:** ask `useHrRights()` in the page too, as a link can open it. Say whom the page is for in the words of the website, and
   say it when the company does not have this part (`isSwitchedOff`).
6. **Screenshots:** `<HrNoScreenshots />` on a page with pay, bank or ID numbers, a code, or photos of the staff.
7. **Words:** port the texts and rules of the website's `features/hr` into `lib/hr` under the same names, and hold them to the website's
   source with a test, as in `history-words.test.ts`, `code-form.test.ts` and `status-words.test.ts`.
