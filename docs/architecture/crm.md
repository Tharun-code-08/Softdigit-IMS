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

## Jobs

`crm-follow-ups` runs every minute and reminds owners of follow-ups that are due, once each, through the outbox.
