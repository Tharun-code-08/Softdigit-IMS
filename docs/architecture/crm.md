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
   `test/crm-access.e2e-spec.ts`, which fails for a route it does not know.
2. **Status** follows facts (`leads/lead-status.ts`), forward only, or a person. An answer typed into a form is not a
   contact: only a call that was answered is. Every change writes an event and names the rule; the last one can be undone.
3. **Setup** (statuses, sources, questions, fields, rules, conversion) is one versioned document per company
   (`setup/crm-setup.schema.ts`), edited in Control Center, in part by the shop owner. Leads store keys, so a key is
   switched off, never removed. Without a published version a company has `STARTER_SETUP`.
4. **May we contact them?** has one answer: `ContactPermissionService.mayContact`. It also reads the stops of customers
   and walk-ins from before the CRM; documents and payment reminders ask `common/contact/crm-stops.ts` in turn.
5. **Customers and quotations** are written by `CustomersService` and `SalesQuotationsService`. `crm_lead:convert` and
   `crm_lead:quote` guard those calls, because the Sales role has no `shop:write`.

## Jobs

`crm-follow-ups` runs every minute and reminds owners of follow-ups that are due, once each, through the outbox.
