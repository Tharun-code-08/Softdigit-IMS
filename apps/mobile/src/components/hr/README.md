# HR in the phone app

What the Owner and HR do at `/hr` on the website, in the words of the website. Rules stand in `src/lib/hr` (pure, each with
its test), requests in `src/hooks/use-hr-*.ts`, what is drawn here, and the pages in `app/(app)/hr`.

## Rules for every page

- What somebody may do comes from `useHrRights()` (`hooks/use-hr-access`), never from `lib/permissions`. The server decides;
  the page only leaves out what it would refuse.
- "Today" is `companyToday()` (`lib/hr/clock`), not the day of the phone. Days are `YYYY-MM-DD`, months `YYYY-MM`.
- Nothing about staff is written to the phone. Every query key starts with a name from `lib/hr/hr-keys`, so that one call takes
  all of it out of the memory. Nothing typed is kept either: no `use-form-draft` and no `use-save-once` here.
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
| A page of attendance | `HrAttendanceOnly` around it: the Owner and HR, once the company has attendance |
| Everybody on one day, or a month | `useHrAttendanceDay`, `useHrAttendanceMonth` (`hooks/use-hr-attendance`). With `employeeId` the month has one person |
| A list that the server sends all at once | `useWholeList` (`hooks/use-whole-list`), which makes of it what `HrList` shows |
| A list page by page whose rows are changed on the page itself | `useChangingList` around `usePagedList` (`hooks/use-changing-list`): the next page waits for the refresh after a change |
| A photo of the staff in a window | `<HrNoScreenshots />` stands on the page or the card that opens it: a window has what the page has at that moment |
| The day, the month or the week of a person, and a report | `dayPage`, `monthPage`, `rosterPage`, `reportPage` (`lib/hr/hr-pages`) |
| Times or a result by hand | `HrCorrectSheet` for one day, `HrEnterByHandSheet` with the person and the day to choose, `HrCorrectManySheet` for many days |
| How a person checks in, on their page | `<HrCheckInWay employeeId name />`. It asks for its own rights and shows nothing without attendance |
| The face check of a person, on their page | `<HrFaceCheck employeeId name />`. The same, and nothing while the company has no face check |
| What a new line does to the others, such as of a shift or a way of checking in | `otherLinesText` (`lib/hr/roster-text`) |
| A page of the roster | `HrRosterTabs` on top of it, and `useHrRosterWeek`, `useHrShifts`, `useHrHolidays` (`hooks/use-hr-roster`). What is read again after a change: `ROSTER_CHANGES`, and `SETUP_CHANGES` for shifts, holidays and shops |
| Giving shifts to one person or many | `HrAssignSheet` with what it starts from: `startEmpty`, `startUsual`, `startDay` (`lib/hr/assign-form`) |
| A reason that is asked for only when a day is over | `useHrReasonAsked` (`hooks/use-hr-reason`) around what is sent: the server can have the next day already |
| A report about a period | `HrReportList`, a line in `REPORTS` (`lib/hr/report-text`) and its columns to sort by. The website has the reports about pay as tabs beside these. They have a page of their own here, `pay-report`, and `app/(app)/hr/reports` gets their chips, which lead to it |
| The shop of a list | `useHrShopText` (`hooks/use-hr-setup`) says which one, in the line above the rows, and `HrShopSheet` changes it. What stands above the rows does not scroll, so a search, one stepper or chips and that line are enough on a small phone |
| Sorting a list that is there as a whole | `sortRows` (`lib/hr/sort-rows`) |
| What one does on a page, in the bar on top | `HrTopButton`, which is only an icon with large text |

### Leave, month close and the privacy notice

- A page stands inside `HrLeaveSwitch` (the company has leave, and the person may see it) or `HrLeaveStarted` (leave also has a
  first day, which it hands on), and one about permission also inside `HrPermissionOnly`. The lists have `HrLeaveTabs` on top.
- A page about the privacy notice stands inside `HrNoticeOnly`. Month close is there once the company has the setting `CLOSE_FROM`.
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
| A list that comes in one piece, or without its rows in `data` | `wholeList` (`hooks/use-hr-leave`) makes one of it for `HrList` |
| A list whose pages have numbers, beside sums of all of it | `useHrNumbered` (`hooks/use-hr-numbered`): `usePagedList` reads neither |
| A list below what can be done with all of it, such as a month | `HrHeadedList`: its head stays while the rows load, are empty or fail |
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
| Keys, and what is read again | `hrKeys.pay…` has one for every answer of payroll. `useHrSender(PAYROLL_CHANGES)` after a step of a run, an advance or a due, `PAY_CHANGES` after a change of what one person is paid or where it goes, and `PAY_SETUP_CHANGES` after a step on Pay setup (`lib/hr/hr-keys`). Pay leaves the memory a minute after its last page |
| Types of the answers | `lib/hr/pay-types`, as far as two parts read them |
| Amounts | Text, as the server sends them: `rupees` to show one (`lib/hr/payroll-format`), `paise` to compare and `sumOf` to add up (`lib/hr/amounts`), never `Number(a) + Number(b)` |
| A field for an amount | `HrMoneyField` (`HrFields`), with `wrongAmount(typed)` before and `sentAmount(typed)` in what is sent (`lib/hr/amounts`) |
| A month | `HrMonthField` to go from one to the next, `HrMonthChoice` (`HrPayFields`) for one of a few |
| The month that a page is about before the start | `useAskedMonth(setup.firstMonth)`: `months` to choose from, `asked` for the server, `setMonth`. It stands in the address as `month` |
| From which account of the books something was paid | `useHrMoneyAccount({ how, date, isNeeded })` (`hooks/use-hr-money-account`) with `HrMoneyAccountField` (`HrPayFields`). `how: 'ANY'` where nobody says how. What else has to be confirmed about the books stands with the page |
| A change that waits for the Owner | `<HrWaitsNote what="amount" />` in the window before it is saved, and `HrChangeList` for what waits or was refused. After a save `isWaiting(answer)` (`lib/hr/pay-types`) with `CHANGE_WORDS.sent` (`lib/hr/change-words`) in place of what was done |
| A name with its amount, a line of a payslip, totals | `HrAmountRow`, `HrAmountLine`, `HrTotals` (`HrAmounts`) |
| Names and states of a run | `titleOfRun`, `runInWords`, `runStatus`, `runMarks`, `isLateRun` (`lib/hr/payroll-format`). A run of the server gets its `month` with `withMonth` |
| Words of pay | `salary-text` (PF, ESI, what a line pays), `pay-part-text` (kinds of parts), `payslip-text`, `change-words`, `inOwnersRunText` for those whose pay only the Owner sees |
| Payslips of a person, and their files | `useEmployeePayslips`, `usePayslipFiles` (`hooks/use-hr-payslips`) and `HrEmailPayslipSheet` |

The pages, with the file in `app/(app)/hr` and the helper for a link (`lib/hr/hr-pages`, and `runPath` in `payroll-format`):

| Part | File | Asked for | Link |
|---|---|---|---|
| Runs | `payroll` | | `PAYROLL_PATH` |
| | `payroll-run` | `id` (a month, or the id of a run), `part` (`RUN_PARTS`), `person`, `of` (month) | `runPath`, `runPartPath` |
| | `payslip` | `run` (as `id` above), `person` (or the id of the payslip, where somebody has more than one in the run) | `payslipPath` |
| | `payroll-leaver` | `person`, or nobody yet | `leaverRunPath` |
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

- Those helpers give the address of the website. Open it with `openHrAddress`, or give it to `HrRow`: it opens here as soon as the page is
  built, and on the website until then. Links of the server, such as of a finding, go the same way. Never `router.push` to a page of
  another part.
- A page is switched on by taking its line out of `NOT_BUILT` in `lib/hr/hr-links`. Every link, the tabs and the rows of the record follow
  by themselves, and `hr-links.test.ts` fails while a file is there and its line too. Its title goes into `_layout` under the comment of
  its part.
- A page about the pay of one person stands in `HrEmployeePage needs="payroll:read"` and not in the gate. It asks `usePayRights().of(employee)`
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
- `/hr/payroll` shows the list of the runs in its simplest form. Starting one, and the filters, are still to come there.

#### The pay of people

Built: `employee-salary`, `employee-payslips`, `employee-bank`, `pay-structures`, `pay-changes`, `pay-covers`, `pay-advances`, `pay-advance`,
and `pay-advance-give`, which the website has as a window and which only the list of advances opens. What other parts can use:

| For | Use |
|---|---|
| The pay, the pay lines and the accounts of one person | `useEmployeePay`, `usePayLines`, `useBankAccounts` (`hooks/use-hr-pay-people`), with the types in `lib/hr/employee-pay-types`. Ask `isHiddenNow(query.error)` (`lib/hr/pay-hidden`) before anything is drawn: after such a refusal the last answer is still there |
| Setting and ending a part of pay, in both payrolls | `HrSetPaySheet` and `HrEndPaySheet` (`HrPaySheets`), by the rules of `lib/hr/pay-line-form`. Pay lines have no version and no key: after a lost answer the window looks at the lines of now before it sends anything again, and sends nothing else once an earlier try turns out to be saved (`savedOf`) |
| PF, ESI and the facts of a person | `HrCoverCard`, and `HrPfSheet`, `HrEsiSheet`, `HrFactsSheet` (`HrCoverSheets`, `lib/hr/cover-form`). `acceptRequest` takes many people; the server answers 200 also for those whom it left out |
| Professional tax of a person | `HrTaxCard` and `HrTaxSheet` (`HrTaxCard`), with its buttons and sentences in `lib/hr/tax-text` |
| One more look before a yes about pay, with nothing to type | `HrPayYesSheet`. It sends what the page showed when it opened, and its button stops once somebody else has changed it |
| An account or a UPI ID from a day on | `HrAccountSheet` and `HrTakeBackAccountSheet`. What came of a save is `accountSaved` (`lib/hr/account-text`): `waits` in that answer only says whether a change by this person would wait |
| The full account number | `HrHiddenNumber` with `check`, which throws the words to show when the number may belong to another account by now |
| PF, ESI and tax of everybody | `HrCovers`. What a row says, and accepting for many in steps with who was left out, is `lib/hr/cover-list` |
| Advances and what else is owed | `useAdvances`, `useOwedEntry`, `useAdvanceLimits` (`hooks/use-hr-pay-owed`), with the types in `lib/hr/owed-types`, the words in `owed-text`, and what can be done with one in `owed-steps`. Its page is `advancePath(id)` |
| Money that is written down with a key | `useSentTries` (`hooks/use-hr-pay-owed`) in the page, not in the window: `send(content, (key) => sender.send(…), known)`. The same content keeps its key until it was answered, `isLost` says that exactly this got no answer, and `hasLost` that something may be stored: ask before something else is sent then (`ANOTHER_ONE`, `lib/hr/owed-steps`). `known` are the ids of what stands on the page: when a window opens and what got no answer has come since (`isStoredIn` with `knownOf`), the same once more is another one, and `settle` gives it a new key. `forget()` once something was taken back |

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
2. **Link:** a line in `PAGES` of `lib/hr/hr-links`, from the address on the website to the one here (those of payroll are there: see
   above). Then the cards of HR home,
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
