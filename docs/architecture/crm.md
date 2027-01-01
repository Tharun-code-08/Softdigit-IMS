# CRM: how leads are kept, and who sees them

Module `crm` (`apps/api/src/modules/crm`), app `crm`, off by default. Step 1 of #1089.

## Records

- `CrmPerson` is somebody the company knows, without any detail. `CrmContactPoint` holds their phone (E.164) and email
  (small letters); one per company, so the same number is the same person. A landline or junk is kept as text and never matches.
- `CrmContact` is what **one shop** knows about a person: name, phone, organisation, linked customer. Another shop never
  reads it. It learns only that the person is known.
  Two colleagues who each find the same person have one contact each, so neither reads or changes the other's words;
  a manager can merge them.
- `CrmLead` is one enquiry. The same person may have many. A lead without a shop waits in the company list.
- `CrmActivity` is what people did or plan (call, note, follow-up). `CrmLeadEvent` is what happened (created, owner,
  status, converted, quotation). The history on the page joins both.
- `CrmContactPermission` rows are only added (a trigger refuses changes). The latest one counts.

## Rules

1. **Access** is decided in `access/crm-access.ts` and nowhere else. A new route also needs a line in
   `test/crm-access.e2e-spec.ts`, which fails for a route it does not know. Comments and files of a lead
   (`record-comments`, kind `crm/leads`) and the AI tools ask the same rule.
   A folder of sales persons is a team; the login on the folder leads it and sees and works the leads of its people
   (`crm-groups/teams.ts`), in the shops where the leader works. Whoever edits the tree without `crm_lead:company`
   cannot give a leader more people.
2. **Status** follows facts (`leads/lead-status.ts`), forward only, or a person. An answer typed into a form is not a
   contact: only a call that was answered is. Every change writes an event and names the rule; the last one can be undone.
3. **Setup** (statuses, sources, questions, fields, rules, conversion) is one versioned document per company
   (`setup/crm-setup.schema.ts`), edited in Control Center, in part by the shop owner. Leads store keys, so a key is
   switched off, never removed. Without a published version a company has `STARTER_SETUP`.
4. **May we contact them?** has one answer: `ContactPermissionService.mayContact`. It also reads the stops of customers
   and walk-ins from before the CRM; documents and payment reminders ask `common/contact/crm-stops.ts` in turn.
5. **Customers and quotations** are written by `CustomersService` and `SalesQuotationsService`. `crm_lead:convert` and
   `crm_lead:quote` guard those calls, because the Sales role has no `shop:write`.

6. **Features** (`setup/crm-features.ts`) are switches in the setup: import, export, dashboard, quotations, comments,
   assistant. A route says `@CrmFeature('…')`; anything else calls `assertFeature`. A setup without an entry has it on.
7. **The AI assistant** only reads (`agent-platform/ai/tools/read/crm-read-tools.service.ts`). Its tools have
   `available`, so they are offered only while the module and the feature are on, and they refuse by themselves too.
8. **Backup** (`backup/crm-backup.ts`): a new CRM table or column goes in there and into `export-policy.ts`. The lists
   have limits of their own, because one that is too long stops the whole file. Comments and their files are not in
   it, as with other records. A workspace too large to be read back gets no file and an error.
9. **Taking an import back** keeps every lead somebody worked on, also one with a comment. What a lead gets outside
   the `crm_` tables has to be counted in `CrmImportService.takeBack`.

## Inbox (step 2)

`crm/inbox`, off by default per company. The webhook calls `WaCaptureService.save` for the company's own number
before anything else runs; `process` then takes each saved message through `ArrivalService`, and the `crm-inbox`
job takes up what failed. A conversation (number and person) has periods, one per shop; access to a period is
`visiblePeriods` in `access/crm-access.ts`. A free message is sent only within 24 hours of the person's last one,
never after a stop. After the 24 hours only an approved message goes (`templates.service.ts`), offers only to
people who agreed to offers. With the switch `email`, `EmailCaptureService` brings new mail of the company address
into the same inbox (the mail stays in `mail_threads`); it never makes a lead by itself and waits without a shop
until a manager gives it one. Chats, their messages and files are not in the workspace backup file.

## Lead forms (step 2)

`crm/forms`, three switches per company (`forms`, `hooks`, `googleLeads`), all off by default. A form belongs to
a shop and a source. Its words are kept in versions that are never rewritten, so a tick can be shown with the text
the person saw. The API serves the form page itself (`/api/v1/public/crm/forms/<key>`): no script of ours, it may
be framed by any site, and no other origin may call it. A form opens only with both Turnstile keys; files only with
the virus scanner (`CLAMAV_HOST`). Links start with `PUBLIC_API_URL`, or the address the web app asks.

Other systems post to `/public/crm/hooks/<key>/<secret>`, Google Ads to `/public/crm/google/<key>` with its key.
Only hashes of secrets are kept; a new secret ends the old one. `IntakeService.keep` saves what came and answers;
the `crm-inbox` job makes the lead, tries again after a failure and marks `FAILED` after the last try. The same
send twice is one submission. An enquiry never changes what is already known about a person or a contact, never
undoes a stop, and records permission only for the number or address it typed. A person with an open lead in that
shop gets an `ENQUIRED_AGAIN` entry, not a second lead. The "Chat on WhatsApp" link carries `(ref CODE)`, which
keeps the form's shop and campaign for the chat. Forms, submissions and their files are not in the workspace backup file.
Facebook and Instagram lead forms are not built.

## The Bin, and many at once

Deleting a lead or a deal sets `deleted_at` (`crm/bin/`, #1171). Only whoever manages its shop may. `visibleLeads` and
`visibleDeals` leave it out; a reader that goes to the table itself says `deletedAt: null` or stands in
`bin-readers.spec.ts` with its reason. A converted lead and a won deal cannot be deleted. Open deals go with their lead,
with the same time on both, and come back with it; a lost deal stays as a figure. Waiting automation runs are stopped
for good and a pending approval is refused. A person who writes again is not made a lead by themselves while the
deleted one waits. An order that comes from a quotation of a deleted deal takes the deal and its lead out again. The
`crm-bin` job removes records after 30 days, with the person when nothing else, no permission and no stop, is known.

`POST /crm/leads/batch` and `/crm/deals/batch` do one action on up to 500 records, each by the rules of a single change
and in its own transaction. A refused one is named with the reason. The new owner gets one notice, and no automation
hears of it (`unheard`), because a company has 500 runs a day.

## People and companies

A person (`CrmContact`) and a company (`CrmOrganisation`) have a page each (`crm/people/`, #1171). They are seen through
leads and deals, and by whoever added them without a lead (`owner_id`). `CustomerPartsService` collects what the shop
has with them, each part by the rights of its own page: one the reader may not open is null. The money part is the
statement of Accounting, shown only when the owner switched it on (`customerMoney` in the setup) and only with
`accounting:read`. `POST /crm/leads` takes a `contactId` for a person who is known, so the lead goes to exactly them.
Companies stand in each other through `parent_id`; changes to that take one lock per shop, so no circle can form.
`GET /crm/duplicates` lists pairs for managers; "Not the same" is kept in `crm_not_same`, which is not in the backup yet.

## Tasks and the work on a deal

A task (`CrmTask`, `crm/tasks/`, #1171) is work to be done by a day; a follow-up stays the next contact with a lead.
`visibleTasks` decides who sees one: whoever has it, whoever gave it, their team leader, and those who see every lead of
the shop. It hangs on at most one record, and that record's name is told only to who may open it, because a task can be
given to a colleague who may not see the lead. Ticking a repeating task makes the next one (`previous_id` is unique, so
it is made once); taking the tick back removes it again. Reminders go out with those of the follow-ups.

Deals carry comments and files like leads (`DEAL` in `record-kinds.ts`). A comment on a lead or a deal can name
those who may open it (`CommentMentions`, `access/who-can-open.ts`); each gets a notice that opens the record. `CrmDealContact` keeps what a person has to say in a deal, and makes
that person visible to whoever sees the deal. `CHANGED` events carry `data.changes` (`{ field, from, to }`), written by
`leads/changes.ts` and cut for hidden fields by `shownChanges`; older events only have `data.fields`.

## Email that staff start, and lists

`email/start-mail.service.ts` (#1171) writes first: it checks the stop list, finds or makes the chat of the address, sends
through `InboxService.sendOwn` (one key, one mail), files the mail in Mail so that the answer finds it, and writes an
`EMAIL` line into the lead's history. It never takes a chat from a colleague or out of the company list, and a company
starts at most 200 a day. Templates (`CrmEmailTemplate`) know the blanks of `email-blanks.ts` only.

An import is of `leads`, `people`, `companies` or `deals` (`CrmImport.what`); a deal always comes with its lead, and only
into an open stage whose rules the row meets. Columns can go to the shop's own fields (`field:<key>`). "Update" changes the
details of the people the importer works with and never a phone number or email; what was there before is kept in
`old_values` for 30 days. Deals and people can be exported as leads are (`reports/list-exports.*`).

## Deleting a person, and what a shop keeps

`erasure/erasure.service.ts` (#1171) deletes one person in every shop, for the Owner only. Won and lost deals stay as
figures on a nameless contact; the customer in Inventory and its documents are never touched. `CrmErasure` records the
request without a name. `CrmErasedPoint` keeps a salted mark of each number and email: `ContactPermissionService` answers
"no" to everything but a new enquiry of their own, and imports leave the row out. A new CRM table has to be written into
`erasure-tables.spec.ts` with what happens to it.

`cleanup.closedLeadMonths` in the setup (off at first) puts old closed leads into the Bin once an hour.

The backup holds every CRM list except files, secrets, connections to Meta and the cost lines of the AI
(`backup/crm-backup.ts`, `crm-backup-more.ts`). Lists that only grow hold their newest 100,000 rows. A restore starts
nothing: forms are closed, campaigns and automations stopped. Whoever had their data deleted after the file was made is
left out of it, as long as the workspace the file is from still exists.

## Service desk (round 2, step 5)

`CrmComplaint` is the ticket; there is no second list. Each has a number in its company. With `serviceDesk` on it also has a
kind (`TICKET_KINDS`), a priority and a deadline: `service.hours` of the setup, counted in working hours
(`afterWorkingMinutes`). `TicketDeadlines` runs with the `crm-care` job and tells a manager once about a late one
(`raisedAt`, outbox `crm.ticket-late`). `visibleTickets` in `crm-access.ts` says who sees it; comments and files are
record comments (`TICKET`). The care rule `SOLVED` asks a customer with the feedback link whether it was solved; "no" opens
the same ticket again. The reports are `tickets` and `ticket_kinds`.

## Campaigns to leads, by email, and later (round 2, step 5)

A group is of customers (`{ all }`) or of open leads (`{ of: 'leads', all }`). Of leads it holds only those its approver may
see, and no condition reads a field that can be hidden. `SCHEDULED` waits for `startAt`; the sweep then makes it `RUNNING`,
and working hours and the daily limit count as always. `campaign-list.ts` takes the next person from the list for both
channels; `CampaignSender` does WhatsApp and `CampaignMailer` email.

Mail the program sends by itself goes through `email/offer-mail.service.ts`: only from the shop's own server or domain, only
with a permission on record, never after any stop on that channel, never to an address that bounced or complained
(`CompanyEmailSuppression`), and at most `emailOffers.aDay` in 24 hours. The stop link (`stop-link.ts`) is a signed contact
point, works without signing in and never ends; opening it changes nothing, posting to it stops offers (RFC 8058). It is
recorded for offers only, so bills still go. Bounces and spam reports come from the mail provider, so only for mail from the
shop's domain; from a shop's own mail server we know only an address that server refuses at once as unknown. `emailCampaigns` is off until SoftDigit's owner allows it for a workspace.

## Series and the email step (round 2, step 5)

A series is an automation with the trigger `by_hand`, started for one lead by staff (`POST crm/leads/:id/series`). Before every
step `series.ts` looks whether the person answered on any channel, was spoken to, enquired again, said stop or became a
customer, and then ends it; like every run it also ends when the lead is closed. A step that writes is passed over after any stop on its channel, whatever that stop was for.
The `email` step (`auto-mail.service.ts`) is written into the chat and the history like a mail of staff.

## Chat box for a website (round 2, step 5)

`CrmSiteChat` belongs to a shop and names the web addresses it works on. `box.js` only makes a button and a frame; the page
in it has `frame-ancestors` with those addresses and talks to this server alone. A visitor has a token in the browser;
`CrmConversation.visitorHash` is its hash, and every read needs it. The chat is a `WEBSITE` conversation in the inbox with the
rules of all chats. What a visitor types is not checked: staff get a note that says so, a known person is not changed by it,
and "stop" counts for that chat only (`visitor-chat.ts`). The page asks for news every five seconds. Files are not taken.

## Help articles (round 2, step 5)

`CrmArticle`: one list for the company, read by everybody who works with leads, written by managers. Never public.

## Jobs

`crm-follow-ups` runs every minute and reminds owners of follow-ups that are due, once each, through the outbox.
