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
