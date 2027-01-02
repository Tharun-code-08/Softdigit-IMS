# The kit of the phone app

One way to draw a list, a form and a window, for every page. Rules stand in `src/lib/kit` (pure, each with its test), what holds them
together in a few hooks, and what is drawn here. HR stands on the same pieces under its own names (`components/hr/README.md`).

Two tests hold it together: `lib/kit/kit-imports.test.ts` (the kit knows nothing of HR, and HR writes nothing that is typed to the phone) and
`lib/kit/old-style.test.ts` (what pages still do by hand may only become less: whoever moves a page lowers its line). Six more hold the look and the words, below.

## A list

| For | Use |
|---|---|
| The page of a list | `ListPage` inside `Screen`: the search, chips as its children, the rows with all their states, and `add` for the one "New" in the bar on top. An empty list offers the same, and a search without a hit offers "Show everything" |
| Who gets that "New" | `useCanMake('sales-orders')` (`hooks/use-apps`), by the id of its link in `lib/apps/manifest`, whose `create` names the page and the rights. The Homes, the "+" and a scanned product take their jobs from the same place (`lib/apps/jobs`), so no page writes the rule itself |
| The rows, page by page | `usePagedList` (`hooks/use-paged-list`), 25 at a time. `sizeParam: 'take'` where the route has that name |
| What the app reads of an answer | Its contract in `src/contracts`: `contract` of `usePagedList`, and `answerOf` (`lib/answer-check`) for one record. The server's tests hold their routes to it. A field that is read anew goes in there, and a body that is sent anew into `requests.json` |
| A server that sends the list as a whole | `paged: useServerCan('…')`: without it no page is asked for, and nothing of `pagedParams` is sent, such as `search`. Leave `search` of `ListPage` out then too |
| An answer that is always the whole list | `useWholeList` (`hooks/use-whole-list`) |
| An answer of another shape, or with sums over all its rows, such as a report | `read` of `usePagedList`, with `readReport` (`lib/report-page`) for the reports: the sums stand in `list.first`. Some of them send another answer without a page: `params: { page: 1 }`. `sizeParam: null` where the route refuses to be asked for a size |
| A page with a head above its rows, such as a month | `HeadedList` |
| What was said, drawn from its end, such as a chat of the CRM | `TalkList` |
| The messages of a conversation | `Thread`, which goes down to the newest, but not while somebody reads further up. `talk` says which conversation it is, and `written` what the person has sent last |
| Search and filters in the address | `useListAddress` (`hooks/use-list-address`) with the rules of `lib/kit/address`. Give `ListPage` `part={JSON.stringify(asked)}`, and never a `key` of the filters: the keyboard would close at every search |
| A row that opens its page, a wide table, chosen rows | `OpenCard`, `FoldedRow`, `ListBar` |
| Rows that are ticked, to do something with them together | `TickCard` with a `ListBar` below the list. What is ticked is kept by a key of its own and as it stood then, as its place in the list changes, and a search leaves rows out (`lib/low-stock-ticks`) |
| The days from one to another | `onFilter` of `ListPage` opens `DaysFilterSheet` (`components/DaysFilterSheet`), and `shown={rangeText(asked)}` says them (`lib/day-range`) |
| The spinner over a list | Turns only after a pull (`usePulled`), not each time the list is read again by itself |
| The titles of a section | `sectionLayout({ index, new, id })`. A `Stack` by hand takes `useHeaderOptions()` (`hooks/use-bar-above`) as its `screenOptions`, or its bar leaves room for the clock twice while the bar below stands above it |
| A list that can be long | The same `renderItem` each time: `useCallback`, or a function outside the page. Then only rows that have changed are drawn again (`(tabs)/products/index`) |

## A form

| For | Use |
|---|---|
| Something new | `useCreateForm` (`hooks/use-create-form`) with `FormPage` and `SaveFooter` |
| A change of a record | `useEditForm` (`hooks/use-edit-form`) with `FormPage` and `EditFooter` |
| A window | The same hooks with `keepsDraft: false`, and `FormSheet`. The component that calls the hook is there only while the window is open |
| Fields | `Fields`: `TextField`, `ReasonField`, `MoneyField`, `DayField`, `TimeField`, `YesNoField`, `ChoiceField`, `StateField`. Each takes what `form.field(name)` gives. Around anything else, such as the search for a customer: `MarkedGroup` |
| Something that holds several fields of its own | `groups: ['own']` in the form, and `errors={form.groupErrors('own')}` (the company's own fields, below) |
| Lines | `errors={form.lineErrors('lines')}` on `SaleLinesEditor` and `PoLinesEditor`, with `lines: { lines: SALE_LINE_MARKS }` and `names: { items: 'lines' }` in the form |
| What another page fills in, and is too much for an address, such as the products that are low | `leaveSeed` and `useOrderSeed` (`lib/order-seed`, `hooks/use-order-seed`), through `useOrdering`: taken once, with a question when something is half typed. What was seen of each goes along with the save, so that two people do not order the same |
| Taking something out | `useUndo` (`hooks/use-undo`): it is gone at once, and the message offers it back |
| Today | `companyToday()` (`lib/kit/clock`), the day of the company and not that of the phone |

The pages of sales orders (`app/(app)/sales-orders`) are the example to copy from.

```tsx
const form = useCreateForm<OrderForm, OrderBody, SalesOrder>({
  form: 'sales-order-new',
  start: () => emptyOrder(scope.shopId, companyToday()),
  isEmpty: isEmptyOrder,
  send: postSalesOrder,
  route: (id) => `/sales-orders/${id}` as Href,
  what: 'order',
  saved: (order) => (order ? `Order ${order.soNumber} saved as a draft` : 'Order saved as a draft'),
  names: { items: 'lines', customerId: 'customer' },
  lines: { lines: SALE_LINE_MARKS },
});
useShopOfForm(scope, { current: form.values.shopId, isFresh: form.isFresh, locked: form.locked }, (shopId) => form.fillOver({ shopId }));

<FormPage form={form} foot={<SaveFooter {...form.foot} label="Save order" reason={reason} onSave={() => void form.submit(body)} />}>
  <DayField label="Order date" {...form.field('orderDate')} />
</FormPage>
```

- Every field of the form stands in `start`, also an empty one: what is not there is not kept, and not brought back.
- `set` is for what the person does, `fill` for what the form does by itself, such as the customer of the page it was opened from, and
  `fillOver` where nothing else is possible. What was filled in is no typed work: leaving loses nothing, and no draft is kept of it. Fill in
  what a link has brought along while `form.isFresh`.
- The name of a form stays: unfinished saves and drafts on the phones stand under it. Two forms with one name find each other's. `shownFrom` reads
  a save that an older version of the app kept without the form.
- `submit(body, wrong)`: what the form finds wrong itself goes in as `wrong`, by its own names. Nothing is sent then, the fields are marked,
  and the first one comes into view, as after a refusal.
- `reason` of SaveFooter turns its button off, so it is only for a wait: no signal, prices on their way. What is missing goes in as `wrong` at the tap.
- Leaving asks by itself: "Keep as a draft", "Discard", "Stay here", or in a window whether it may be lost. It does not ask after a save, about
  what was sent and is on the phone, at a sign-out, at a switch of company, nor when nothing differs from the start.
- A form that is opened with a draft says so on top, with "Discard draft".
- A form that makes something of a record, such as the delivery of an order: `ReadGate` (`components/forms/EditGate`) in front of it, and `useInsteadOfForm` (`hooks/use-instead-of-form`) in it for why it is
  too late or not offered. Never decide that before the form is there: a save without an answer can be the very reason, and only the form settles it (`delivery-notes/new`, `eway-bills/new`).

A change is sent without a key, as sending it twice changes nothing more:

- `opened` is the record as it was read, with its `updatedAt`. Draw the form once the record is there. What is typed lies over it, and only
  that is sent and kept as a draft.
- `send` gets `{ typed, values, opened }`. Where the server compares versions it sends `unmodifiedSince(opened.version)` as its headers. Where it does
  not, `askFirst` has the record read before, and asks when somebody else has changed the same fields.
- After a lost answer, or when the record is another one by now, it is read again: when it stands as asked, it is saved. So `read` has to ask the
  server, and fields that are written differently each time need a rule.
- `same` also counts at each letter, so it must not take "50." for "50". What is only written otherwise once it is saved, such as lines with new ids or a price that
  was left to the server, goes into `stands`.
- `sendOver` sends over the version the form was opened with, and once more when the record has a new version although nothing in the form is another thing.
- `placeOf` says where line N of the request stands in the form, where not every line is sent (`goods-receipts/edit`): a refusal then marks the right one.
- With more than one request throw `SavedInPart` for a later one that fails: what is saved no longer counts as typed.
- Something that comes after the save, such as sending a quote at its new price, goes into `onSaved` and not into `send`: after a lost answer `send` is not run again when
  the change is found in the record.
- When the record cannot be changed any more, show why in place of the form and call `useDropDraft`: `EditGate` (`components/forms/EditGate`) does both, and has the record
  read anew before the form is drawn. `sales-orders/edit` is the example to copy from.

## The page of a document

| For | Use |
|---|---|
| The page | `RecordPage`: number, state, who and how much on top, the cards of the page as its child, and at the thumb one main action. The rest stands under "More actions", and "Send or print" beside it. What is on the page stays when a new reading fails |
| Which record it is | `record={{ kind, id }}`, one line in every page. `RECORD_KINDS` (`lib/kit/record-kind`) says what each kind has besides: whether Ask AI can open it, and where its comments stand. A page that is no `RecordPage`, such as a count, draws `RecordTop` itself, and `CommentsRow` for its comments |
| A button of its own in the bar on top | `top`, with a `TopButton`. Never a `Stack.Screen` with a `headerRight` beside it: one of the two would be gone |
| What can be done | `useActions(SALES_ORDER_ACTIONS, order)` (`hooks/use-actions`). The rules stand in `lib/kit/actions`, one file for each kind: when, by whom, what is asked, and how one sees that it is done. The first that applies is the main one, but never one with `tone: 'danger'` or `isAside` |
| How it stands | `documentStatus(kind, code)` (`lib/kit/document-status`): one line for each kind, in the words of the website. `statusChips` has the same words for the chips of a list |
| A step: confirm, post, cancel | `useStep` (`hooks/use-step`), one for the whole page. `step.take(record, { id, rules, send })` with the `step` of the action as its rules |
| A step that asks for something first | `StepSheet`: a reason, or the counted cash as its children. Fields of its own stand in `useTyped`: hand on its `isChanged` as `isTyped` and its `looks`, mark what is wrong in `onConfirm`, and answer `{ end: 'ignored' }` then (`components/EwayBillSheets`). It closes by itself, also once "Check" has found the step done |
| PDF, paper, WhatsApp | `handOver` of `RecordPage`, with `paperOf` and `whatsAppOf` (`lib/kit/hand-over`). `before` for what has to be asked first. A paper that the server finds only in its own shop gets a `shopId` |
| Something to decide first | `Panel`, in the `notes` of the page |

```tsx
const step = useStep({ record: order, reread: () => rereadRecord(queryClient, soKeys.detail(id), () => readSalesOrder(id)), onChanged: refreshOrders });
const actions = useActions(SALES_ORDER_ACTIONS, order);
<RecordPage query={query} about="this sales order" head={head} actions={actions} onAction={onAction} step={step} handOver={handOver}>
  {(order) => <Section>…</Section>}
</RecordPage>
```

- The hook of a record reads it with `subscribed: useInFront(xKeys.detail(id))`, its own key (`hooks/use-in-front`): behind another page it is not asked for again until it is back in front. `usePagedList` does
  so by itself, and a hook for anything else that a page reads does the same. Where a form is drawn from a record that was read anew (`isAnew`), it stays subscribed.
- A step is not queued. Without a signal it is refused, and one is on its way at a time.
- After a failure the record is read again. `stands` says what became of it: `done` as asked, `other` when it is over but not as asked, `open` when it is as before.
  Where something is typed, such as counted cash or serial numbers, it compares that and who did it (`submittedAs`, `closedAs`, `fulfilledWith`), or else a colleague's
  other count would pass for one's own. Name also the states that come after the one you ask for.
- `reread` has to ask the server and to throw when it cannot (`lib/kit/reread`). `refetch()` of React Query does neither: it answers with what it had.
- A step has the key `<id>:<step>`, so it can happen only once in the life of a record. What can happen again is `isRepeatable`: whatever sends an email, and what comes again after it was sent back,
  such as submitting a count. Each time then has a key of its own, the same one until an answer has come, also when the page is left meanwhile. Without it the server takes the second time for the first, and sends nothing.
- `stands` is left out for what the record does not show, such as an email. Then the page offers no "Check", and trying again does no harm.
- `isFresh` asks "Confirm it's you" each time. `isLast` is for a step that takes the record away: leave the page in `onDone`, but only while `isHere`, and do not read its query again.
- Out of a `StepSheet` go on to another page only once `take` has answered: the window holds the page while its step is on its way.
- Something that makes another record, such as the bill of an order, is a save and no step: `useSaveOnce` with a name of its own, and `UnknownSavePanel` in `notes`
  (`useMakeInvoice` in `hooks/use-invoice-from`).
- A page gets its PDF once and uses the file again until the record is another one (`version`, its `updatedAt`).

## Ask AI on a page

| For | Use |
|---|---|
| Where its button stands | `PLACES` in `lib/ask-ai`, one line for each section: `round` over the tabs and the lists, `top` on the page of a record, `none` for forms, the till, HR and the CRM. A new page without a line fails `ask-ai.test.ts` |
| Room for the round button | `ListPage` and `HeadedList` leave it. A page that scrolls in another way adds `useAskAiRoom()` (`hooks/use-ask-ai`) to its `paddingBottom`. Nothing else stands at the bottom of such a page |
| Opening the chat | `openAskAi({ about })` with the record, or `{ from }` with the page (`lib/open-ask-ai`). Never `router.push('/assistant')`: there is one page for the chat, and with a record over it that is gone back to. What a notification leads to goes through `openNoticed` |
| The page of a record that somebody may open, or null | `useRecordRoute` (`hooks/use-record-route`) |

## Comments and files on a record

`RecordPage` draws them as its last card for each kind that has `comments` in `RECORD_KINDS`. Rules stand in `lib/comments`, and what reads and sends in `hooks/use-record-comments`.

- The comment goes first, and then its files, one at a time. They go on when the page is left. A file that did not arrive stays in the thread, to be sent again.
- What was picked stands only in the memory (`lib/comment-outbox`), under the key that the comment has for it. Once the app was closed the text comes back as a draft, and the files are chosen again.
- The server answers a key with the comment it has made first, and compares nothing. So each tap on "Post comment" has a new one, and only "Save again" has the same.
- The hook stands in the page and not in a window: a window is put away while the app is locked, and taking a photo can take longer than that.
- The photo of a supplier's paper (`PaperBill`) is a comment with the text "Paper bill". It has no place of its own.
- A form that holds something outside of its values, such as picked files, lets go of it in `onDiscard` of `useCreateForm`.

## The tabs, and the bottom of a page

| For | Use |
|---|---|
| A bar of tabs | `tabBarOptions`, `tabIcon` and `hiddenUnless` (`components/TabBar`). The "+" is `plusTab`, alone as the options of its tab: an address beside a button of its own breaks the whole bar |
| One more job in the "+" and on a Home | `create` of its link in `lib/apps/manifest`, and its id in `JOB_LINKS` (`lib/apps/jobs`). `reads` of it: another module of which its form reads something. The assistant names the jobs of Home too: `PHONE_JOBS` of the server |
| One more figure on the Home of Inventory | Its right and where it comes from in `homePlan`, and its row in `stockRows` or `todayRows` (`lib/home/blocks`). Most of them stand in one answer (`useDashboard`): ask for no other one while that has it. A number is the total of the list that its row opens. What is not known is no 0, and Home says that nothing waits only when all is known |
| A new form that keeps a draft | A line in `LEFT_OFF` or in `NOT_OFFERED` (`lib/home/left-off`), or `left-off.test.ts` fails. The Homes show what was left half typed |
| The days of a report | `useReportDays` and `DaysChips`, with the words of the website (`lib/report-days`). They stand in the address |
| One more list on the tab "Documents" | A link in a section with `tab: 'documents'`. It is then not under More |
| A page that an older server does not know, or whose module asks for a right that not everybody there has | `needs` and `besideRight` of its link. They hold for its job too. The page then says itself why it is closed: `screenDecides` in `lib/route-gates`, and a gate such as `components/cash/ExpenseGate` |
| What is said above every page, such as that the phone is offline | `BarAbove`, with what it says in `lib/bar-above`. It pushes the pages down. A page that draws its own top takes `usePageTop()` (`hooks/use-bar-above`), and a window `useSafeAreaInsets`, as it covers the whole screen |
| The last line of a page that scrolls and has nothing at its foot | `usePageEnd()` (`hooks/use-page-end`) as its `paddingBottom`, or the navigation bar of the phone lies over it. A page with neither a bar on top nor tabs, such as the sign-in: `Screen isBare` |
| The words around the pages | `lib/shell-words` for the tabs, the bar on top, the "+" and More, `lib/home-words` for the two Homes, and `lib/assistant-words` for Ask AI: plain objects and small functions, and no text in the component. The names of pages and jobs stay in `lib/apps/manifest` |
| A short message | `showToast`. A long one stays longer by itself (`lib/message-time`) |
| Something that stands or lies at the bottom | The numbers of `lib/bottom-room`, so that the tabs, the round button and the messages do not lie over each other |

## A window, and a part of a page

| For | Use |
|---|---|
| A window from the bottom | `Sheet`, with `Facts` and `SheetText` in it |
| A window to choose from, where a tap beside it closes it | `MenuSheet`, and `SelectSheet` for one of several. Never where something is typed |
| A question | `confirmAction`, or `chooseAction` with more than two answers (`components/ConfirmSheet`). Both decline under the app lock |
| A part of a page | `Section`, `Item`, `Words`, `Buttons`, `Locked`, `NotUpToDate` (`Parts`) |
| What went wrong in it, in red, and told to a screen reader | `ProblemText` (`components/ProblemText`). Under a field the field says it, and over the button of a form `RefusalText` |
| How something stands | `Statuses` with a word and a colour each (`lib/kit/status`) |
| Something that opens with a tap | `Fold`. With `opens` it opens by itself, such as when a field in it is wrong: what is closed is not there, and cannot be scrolled to |
| One month or one day, with the one before and after it | `MonthField`, `DayStepper`, and `Stepper` for anything else (`Steppers`) |
| A button in the bar on top | `TopButton`: only its icon with large text |
| A step that is confirmed each time | `obtainStepUpPass({ fresh: true })` (`lib/auth/step-up`), sent along as `X-Step-Up` |

## The look and the words

What is there already may only become less, and a new page has none of it. A test that fails names the line, how often it is there and how often it may be. Whoever brings a number down lowers the line in
the test, and takes it out at 0. What is searched for stands in `lib/kit/source-rules.ts`.

| Rule | Held by |
|---|---|
| Whatever can be tapped has a role, and a name when it shows only an icon. A field, a switch and a picture have a name, or the picture is left out. `SearchBar` takes its hint for a name. An `Input` without a `label` says its hint too, and still needs an `accessibilityLabel`: a hint can be an example | `read-aloud.test.ts` |
| Nothing is smaller than 12, and sizes come from `typography.size`. `FilterChips`, `ShopChips` and badges stop growing at `typography.most.chip`, the names of the tabs (`components/TabLabel`) at `most.tab`, all else grows: `minHeight` and no `height` around a text, and no `numberOfLines={1}` | `sizes.test.ts` |
| What can be tapped is 48 high with its `hitSlop`. What scrolls or cuts off what is drawn outside of it (`overflow: 'hidden'`) does not hear a tap outside of itself, so it has to be high enough too (`FilterChips`). Two things beside each other are as far apart as both take, or a tap counts for the wrong one | `sizes.test.ts` |
| Colours come from the theme. `fieldBorder` is the edge of a field, a chip and a box to tick, `border` that of cards and lines. Text is `danger`, a filled button `dangerSolid`. A new colour stands out by 4.5 for text and by 3 for lines | `colours.test.ts` |
| One word for one thing, such as "shop" and never "plant", and a capital only at the start of a label. A value that is sent, or that a draft holds, stays as it is | `plain-words.test.ts` |
| A page has the name of the menu of the website | `lib/apps/menu-names.test.ts` |
| A day of a document goes through `formatDate`, a moment such as `createdAt` through `instantText` (`lib/format`), or `stampText` with its time. Both come from the server in the same shape, so the field decides. Amounts: `formatMoney` and `formatCurrency` with the paise, `rupees` without where there are none, `shortRupees` on a narrow tile with the full amount as `spoken` of `KpiTile` | `one-formatter.test.ts` |

## Files

| For | Use |
|---|---|
| A PDF or a photo that somebody picks | `pickPdf`, `pickPhoto` (`lib/files/pick-file`) with the `rule` of the purpose, and `nextName` for its name beside others. With `into` a PDF is copied there and sent from there, which a large one needs. `dropPicked` once it was sent or given up |
| Sending it | `await formWith(file, fields)`, with `UPLOAD_MS` |
| A file of the server | `fetchFile` (`lib/files/fetch-file`). A picture is shown in a `PictureSheet` from the memory, anything else goes through `openFile` or `shareFile` (`lib/files/share-file`) |
| A folder for it | One for each purpose and way, as opening a file empties its folder (`COMMENT_FOLDERS`). It has to stand in `PERSONAL_FOLDERS` (`lib/auth/sign-out-rules`), or a sign-out leaves business papers on the phone |

## The company's own fields

A company can add fields to eight kinds of records, and ask for or hide some standard ones (`lib/company-fields`, `hooks/use-company-fields`).

| For | Use |
|---|---|
| The rules of a module | `const company = useCompanyFields('sales')`, above the form: `own`, `mandatory`, `hidden` |
| In a form | `company`, `own: {}` in `start`, `names: { customFields: 'own' }`, `groups: ['own']`, and `CompanyFields` as the last section. A refusal is then said by the labels, and the settings are read again |
| Before sending | `companyProblems` among what goes in as `wrong`. It answers by the names of the form, and has the standard fields and the company's own. `missingText` is the sentence for it |
| What the phone has no input for | `websiteOnly`: show it in place of the form |
| In the body | `...ownBody(company.own, form.values.own)`. Keep it out of the body of a preview |
| A change | The same with `stored`, the `customFields` of the record. Every required field is asked for, also when nobody touched it. The form starts with `storedAnswers(stored)`, has `same: { own: sameAnswers }` and `joins: { own: joinedAnswers }`, and hands `touchedAnswers` of the opened record and the form to `companyProblems` and `ownBody` (`lib/kit/own-answers`) |
| On the page of a record | `CompanyFieldValues` |

## The shop

Whoever may act in several shops chooses the one they work in, or "All shops", in the bar on top of a tab or in Settings (`components/WorkingShopSheet`, rules in `lib/working-shop`).
The request client names that shop to the server (`X-Shop-Id`), which takes it for the default of a request and never for a right. With one shop there is nothing to choose, and nothing looks different.

| For | Use |
|---|---|
| A list | `const shop = useListShop()` (`hooks/use-shop-scope`): `shop.shopId` for its `shop_id`, `shown={shop.shown}` so that a page without the bar says which shop it shows, and `shop.nameOf(row.shopId)` in the rows, which answers only while they are of several shops. `useListShop(true, asked.shop)` where the address can name another one, as a figure on Home or a notice does. `useListShop(useServerCan('…'))` where an older server knows no shop in that list |
| A form that makes something new | `useShopScope`: `shops` for the chips, `shopId` for what it starts with, and `useShopOfForm` after it. A form that somebody has begun, and a draft, keep their own shop; an empty one goes along; a shop that is no longer theirs is taken out. `isGiven` where the shop is that of something in the form, such as the customer |
| The figures of Home | `figuresShopId`: who is bound to shops gets them for one shop at a time. A row hands it on to the list that it opens, so that both count the same |
| Every shop of the company, such as for the name on an old record | `useShops` |

- A transfer goes between two of `shops`, as the server wants both to be open to the person.
- Without a signal the phone knows the stock only from the lists that it has read, and the list of one shop says nothing about another. `knownStock` (`lib/product-record`) answers null then: show no
  figure, and never 0.
- An answer that hangs on nothing but the shop of the request needs `shopKey` in its query key, or it would show under another shop. Where the server narrows such a list to one shop,
  `narrowedTo` names it for the page, and a record of it is read and changed with `X-Shop-Id` of its own shop (`hooks/use-eway-bills`).
- A request about another shop than the one they work in names it itself (`inShop` of `lib/in-shop`, with null where nothing says the shop), such as a document out of the queue, or a PDF by the `shopId` of its `Paper`. HR is about the whole
  company, and sends its changes as from the shop that the person belongs to (`hooks/use-hr-answers`).
- Changing the shop goes only through `choose` of `useShopScope`, as the order of its steps matters (`lib/working-shop-move`): what is on its way is called off, the settings are lent, and
  everything is read anew once the pages are drawn for the new shop.

## What waits on the phone

Work that is done without a signal stands on the phone until the server has it. `lib/waiting-work` has the one list of its kinds: receipts and issues, the steps of the CRM, papers for Ask AI (`lib/paper-box`), whose
pages are files that go with them, and the numbers of stock counts.

| For | Use |
|---|---|
| Saying how much waits | `useWaitingWork` (`hooks/use-waiting-work`) on a page, with `countedText` and `waitingText` (`lib/waiting-rules`). On the first page of an app `NotSentYet`. Outside of a page `readWaiting` |
| Another kind of work | One more entry in `WAITING_KINDS`. The Homes, the page "Not sent yet", the sign-out, the choice of a company and the sending in the background then know it. `page` where it is settled on a page of its own |
| Writing it | `workStorage` (`lib/room`) in place of `AsyncStorage`, also for drafts and unfinished saves: when the phone is full, the copy of what was read makes room for it |
| A refusal that nobody waits for | `tellRefusal` (`lib/waiting-news`), a whole sentence. Work that is waited for at a form is said there |

One entry of the phone's store must stay below 2 MB, or Android cannot read it back. So a finished row keeps only what the list shows of it, and a list that grows has a limit in bytes (`textBytes`, `lib/text-mark`).

## What the phone has without a signal

Beside the last lists, the phone keeps a short copy of the products, their codes, the storage areas, the open purchase orders and the suppliers: the work copy. It belongs to one person in one company, and goes at every
sign-out, change of company and change of their rights. `lib/work-copy` has its shapes and rules, `lib/work-copy-store` keeps it, and `lib/work-copy-read` asks for what is old.

| For | Use |
|---|---|
| A page that goes on without an answer | `useWorkCopy` and `useNoAnswer` (`hooks/use-work-copy`). What comes from the copy stands beside the answer of a query, and never in it, or it would pass for new. Say how old it is: `asOf(readAt)` |
| A scan onto the lines of a document | `useScanLines` (`hooks/use-scan-lines`): the button, the scanner, the window for a code that no product has, and what went wrong. `onAdd` puts a product on its line and answers what is said. `onUnknown` for a document that takes only certain goods, `panel` for the line that was scanned last, over the camera (`ScannedLine`), and `once` for a document about one product: the scanner closes when it is found |
| What there is of a scanned product | The answer to a code does not say it. `useProductsOf` (`hooks/use-product-facts`) asks for it, and until then it is unknown, never 0. A whole shop: `useShopStock` |
| A code that no product has, outside of a document | It can be the serial number of one unit: `findSerial` (`hooks/use-serials`), before a new product is offered (`ProductScanner`) |
| A scan by hand, such as in a count | `scanForDocument(code, shopId, { phoneFirst: true })`. One more end, `not-here`: nobody knows then whether the code is new, so no new product is offered. Without `phoneFirst` the server is asked first, as at the till, where the price counts |
| Something in it was changed on this phone | `workCopy.change(part, …)` where the new row is known, else `workCopy.markOld(part)`, also after a lost answer. Orders are then read anew at once, the others the next time that the app comes to the front |
| Products | Nothing: `savedProducts` (`lib/saved-products`) has those of the copy too |

### A stock count

A count that is going on is kept beside the work copy (`lib/count-store`), and goes when that goes. What somebody counts is work, and stands apart from it (`lib/count-numbers`): a number goes there first and is sent from there,
with a signal or without.

- `useCountSheet` (`hooks/use-count-sheet`) has the count with these numbers in it, `enterOnCount` (`lib/send-counts`) takes one, and `CountNotes` says what the person has to settle. The rules stand in `lib/count-sheet`.
- A number goes out with its age, never with a time, and with the receipts and issues of this phone that were made before it. While one of those needs fixing, or is only a draft, the number waits.
- Of two people the later number counts. Of two phones of one person the person is asked. Nothing is taken or left out without a word.
- `sendBeforeSubmit` comes before a count is submitted: what still waits would go in as 0.
- `CountWithSave` is the page for a server without `count-lines`.

## Customers and suppliers

`CustomerPicker` and `SupplierPicker` with `adds={{ shopId }}` also offer the last five that were picked, and "Add new" in a window (`components/QuickParty`). Without it they are only the
search, as at the till. `offline` of `SupplierPicker` searches the suppliers of the phone when no answer comes.

## Moving a page onto the kit

1. **Layout:** `_layout.tsx` becomes `sectionLayout({ index, new, id })`.
2. **Hooks of the record:** the list on `usePagedList`, and plain functions beside the query: `readX(id)`, `postX(body, key)` with `idempotencyHeaders`, one for each step that takes the headers, and
   `useRefreshX` for the lists and figures that change with it: with `...MONEY_FIGURES` where it changes what is owed or the books, and `reportKeys.all` where it changes the stock. The search is read again by
   `useStep`, `useCreateForm` and `useEditForm`; what is saved in another way adds `searchKeys.all`. Carry `updatedAt` in the record.
3. **List:** `ListPage` with `OpenCard`. Search and chips in the address, chips from `statusChips`, the shop from `useListShop`. A route that an older server sends as a whole gets `paged: useServerCan('document-search')`; one
   that always had pages keeps them, and only its search waits for that name.
4. **Form:** its start, its problems by field and its body as pure functions with a test (`lib/documents/order-form`), then `useCreateForm`. Keep the name of the form, and add a `restore` or `shownFrom`
   where the draft or the kept save had another shape. Take out `EarlierSavePanel`, and the day and the shop that are worked out by hand.
5. **Page:** `RecordPage`, with the rules in the file of its kind. Look at each against the server before it is used: a button is there only when the server would take it. Nothing compares a status in the page.
6. **Questions and refusals:** no `Alert.alert`. A question names the thing ("Post receipt GR-118? Stock goes up."), and a refusal stands over the button.
7. **Guards:** lower the line of the folder in `lib/kit/old-style.test.ts`, also for the shop that is read by hand, and in the tests of the look and the words, and take it out at 0.
8. **On a phone:** half typed and left, double tap, no signal, lost answer, without the right, with an ended plan, with an older server, and 360 dp wide with the largest text.

### What each area meets

| Pages | Rules in `lib/kit/actions` | Look out for |
|---|---|---|
| `invoices`, `delivery-notes`, `eway-bills`, `accounting/bills`, `pos/receipt` | `invoice`, `delivery-note`, `eway-bill` | `before` of `handOver` asks about a missing e-invoice number, and `paperVersion` (`lib/einvoice`) has the PDF made anew once it has come. A delivery is billed with `useMakeInvoice('dn', …)` and `InvoiceFieldsSheet`, as an order is. Links to an e-way bill name its shop (`ewayRoute`). `pos/receipt` is no `RecordPage`: the change has to be said before the bill is read |
| `purchase-orders`, `supplier-bills`, `supplier-returns`, `material-requests` | `purchase-order`, `supplier-bill`, `supplier-return`, `material-request` | `PoLinesEditor` marks by `PO_LINE_MARKS`. The PDF of a purchase order comes from the shared route now. Choosing an approver or a supplier for a request goes into a `StepSheet` |
| `customers`, `suppliers`, `credit-notes`, `returns`, `payments`, `supplier-payments`, `record-payment`, `statement` | `customer`, `supplier`, `credit-note`, `customer-return`, `payment`, `supplier-payment` | `customers/edit` and `suppliers/edit` keep `customer-new` and `supplier-new`, and take what `QuickParty` sends along. An older version kept some saves as the bare request: `shownFrom`. A statement has a paper of its own, made by hand for `HandOver`. Both lists of payments are `PaymentList`, and both pages `PaymentPage` |
| `products`, `goods-receipts`, `goods-issues`, `stock-transfers`, `damaged-stock`, `stock-count`, `warehouses` | `goods-receipt`, `goods-issue`, `stock-transfer`, `damage-report`, `stock-count` | Receipts and issues are saved by the queue (`lib/warehouse-queue`) and not by `useCreateForm`: `useQueueForm` (`hooks/use-queue-form`) with `FormPage` and `QueueFoot`. What was read about a line goes in by its `complete`, so that it never counts as typed. A list that hangs on the shop of the request names it in its key. The server replaces all lines of a changed draft at once, so each goes back whole, with its serial numbers. A quantity goes out in the unit of the product: what is typed in grams is worked out by `lib/line-units`, and a transfer turns no box into pieces |
| `pos`, `store-closing` | `pos-shift`, `store-day` | `stands` of a count comes from `closedAs` and `submittedAs`. The cart of the till is no form of the kit |
| `cash-bank`, `cash-expenses` | none | Money in and out of an account is turned from debit and credit in `lib/cash-book` alone. An expense has no page of its own, as many who save one may not read its entry: `ExpenseSheet` shows it. What is paid from cash changes the store day too (`useRefreshExpenses`) |
| `approvals` | `approval` | Deciding from the list and on the page is one hook (`hooks/use-decisions`). `decidedBy` compares who decided, and the reason. An entry of the books is not approved before every line of it is shown |
| `people` | `person`, `invitation` | What may be done with somebody is worked out in `lib/people` from the role of whoever looks, the rights of each role and `mayChangeLogins` of the settings. The other shops are replaced as a whole. Switching off and cancelling go on working once the plan has ended |
| `reports`, `finance-reports`, `settings`, `alerts`, `notifications`, `sync-status`, the chats | none | Lists, questions and figures. The password page and the number page keep nothing that is typed: no `useCreateForm` there, as it writes an unfinished save to the phone. A pull on "Not sent yet" (`sync-status`) sends what waits |
