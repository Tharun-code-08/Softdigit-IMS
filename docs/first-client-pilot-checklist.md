# First client pilot checklist

Use this to take the first enterprise client live on tenant configuration. Copy
it into the pilot's tracking issue and tick items there, with a link or name
next to each one as evidence. Do not tick an item because it should work: tick
it because someone did it.

Admin API paths below are under `/api/v1/platform/tenants/:companyId`.

## Before starting

- [ ] Regression suite green on the release going to production
      (`empty-config-regression` and `empty-config-surface`, see
      [below](#the-regression-suite))
- [ ] Production decisions closed: database login role, admin console subdomain

## Map the client's requirements

- [ ] Every requirement is listed and marked as module setting, custom field,
      workflow or policy, or as a gap
- [ ] Each gap has an owner and an answer agreed with the client
- [ ] The client knows the limits of the workflow engine today:
  - Only `invoice-dunning` runs automatically, and only with the
    `graph-execution` feature on
  - Only `notify.customer` and `approval` actions are carried out
  - Only `dunning` policies are evaluated
  - `escalateAfterHours` and `customerTier` are stored but not used
- [ ] Required custom fields are checked against existing records. A new
      required field does not backfill old ones (#167)

## Build in staging

- [ ] Staging company created with a copy of the client's plan and roles
- [ ] Config built, from a template with `POST draft/import` if one fits:
  - Modules: `PUT draft/modules/:key`
  - Custom fields: `POST draft/custom-fields`
  - Workflows: `POST workflows`, then `POST workflows/:id/enable`
- [ ] Draft previewed for each role the client uses: `POST draft/preview`
- [ ] Published: `POST publish`, and the version number noted here: ____
- [ ] Changes reviewed: `GET versions/:from/diff/:to` and `GET audit`

## Client acceptance

- [ ] Client ran their own purchase, sales and stock transfer flows in staging
- [ ] Each role signed in and saw the expected sidebar, forms and fields
- [ ] A user without access could not read a restricted custom field
- [ ] Written sign-off received, from: ____, on: ____

## Rehearse rollback

Do this in staging before production, not after a problem appears.

- [ ] Rolled back to the previous version: `POST versions/:version/rollback`
- [ ] Sidebar and forms returned to the earlier version for a signed-in user
- [ ] Records saved under the newer version still open, and their custom field
      values are still there
- [ ] Time taken noted here: ____

## Move to production

- [ ] Backup taken and restore path confirmed
      ([postgres-backup-recovery.md](postgres-backup-recovery.md))
- [ ] Config exported from staging with `GET versions/:v/export` and imported into
      production with `POST draft/import`. Shop overrides, workflows and policies are
      not in the file, so set those up in production separately
- [ ] Production diff reviewed against staging before publishing
- [ ] Published in an agreed window, and the version number noted here: ____
- [ ] Previous version number noted as the rollback target: ____

## Monitoring and on-call

- [ ] On-call person named for the first week: ____
- [ ] Alerts confirmed to reach that person
      ([RUNBOOK.md](RUNBOOK.md), [hardening-operations-runbook.md](hardening-operations-runbook.md))
- [ ] Client knows how to report a problem and who answers
- [ ] First-day check done: error rate, failed background jobs, audit log

## Close the pilot

- [ ] First client live with their modules, fields and workflows
- [ ] Other companies confirmed unaffected, by checking one company with no
      published config
- [ ] Problems found are filed as issues, and this checklist is updated

## The regression suite

Two end-to-end specs in `apps/api/test` prove that a company with no published
config behaves as it did before this project.

| Spec | What it checks | Compared with |
| --- | --- | --- |
| `empty-config-regression` | API responses for purchase order to goods receipt, sales order to invoice to payment, stock transfer, master data, and the validation errors for 10 create forms | Responses recorded by running the same spec at commit `18ff407`, the last one before this project |
| `empty-config-surface` | Sidebar for owner and four other roles, module names, and that no extra required, hidden or custom fields appear | The sidebar source at `18ff407` |

Ids, dates and generated codes are normalised. Everything else has to match,
apart from two fields added on purpose, which are listed with their required
values in `ADDED_SINCE_BASELINE`: `customFields` (null) and `companyId` on
products.

The baseline in `apps/api/test/fixtures` should not need re-recording. If a
response changes on purpose, add the field to that list with a reason. To
re-record, follow the comment at the top of `empty-config-regression.e2e-spec.ts`
and run it at `18ff407` as the superuser `retail`, which is how CI ran then. As a
restricted login, that commit fails on payments because of the raw SQL bug fixed
in #260.
