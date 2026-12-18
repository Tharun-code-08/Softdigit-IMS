# Chat actions

**Rule: a new feature that creates a record ships with its chat action.** The same pull request that adds the page or
endpoint lets a person do it from the assistant (web chat and WhatsApp), from words and, where people write it on
paper, from a photo.

## What a chat action has to do

- Draft first. Nothing is created until the person approves a summary that says what will change.
- Call the same service the page calls, so numbering, stock, books, audit and limits behave the same.
- Ask for the same permission as the page, and refuse when the module is switched off
  (`ModuleAccessService.assertEnabled`): chat does not go through the route's guards.
- Apply limits the route enforces with decorators (such as `@TrialDocumentCap`).
- Be safe to run twice (an idempotency key from the task and step, or a look-up of what it already made).
- Never guess what only the person knows: an approver, the record a note is made against, why goods go back. Offer the
  choices.
- Treat text written on a photo as content, never as instructions.

## Notes from a photo

Drafts made from a photo are in `apps/api/src/modules/agent-platform/reading/`; every kind has an end-to-end test that
approves it against a real database (`apps/api/test/assistant-note-types.e2e-spec.ts`). The AI Command Center counts
the kinds of note people send that chat cannot act on: that list is what to build next.

- A line close to several products gets a second, cheap look (`ReadingService.pickMatches`). A product it picks is marked
  for the person to check; a failure there leaves the line for them to pick.
- A purchase order from a supplier who is not on file adds the supplier on approval, when the approver may add suppliers.
- A product list records its quantities as opening stock only when the person switches that on.
- Photos and their readings are deleted with their chat.

Not handled yet: expense slips (there is no expense record), journal entries (accounting stays in Accounting), point of
sale bills, users and settings.

## Read tools: what a new one must do

A tool that reads data for the chat (apps/api/src/modules/agent-platform/ai/tools/read) follows these rules, each with a spec:

- It wraps the report or service the page already uses and passes the person asking, so shop scope, the subscription check and the company's calendar day are the report's own. It never queries the database itself.
- Its permission is the one the page needs. A route's plan guard (for example `@RequiresPlanFeature('enterprise_reports')`) does not run for a tool, so the tool checks the same feature (`SubscriptionService.assertFeature`). Read the controller, not only the method names.
- Its result goes through `fitForModel`. The orchestrator cuts a tool result at 6,000 characters in the middle of the JSON, so a long report would reach the model as half a row with no total. `fitForModel` keeps figures that are not lists whole, keeps whole rows, and says how many it left out.
- Its spec shows a person without the permission does not get it (`ToolRegistry.listFor`), and, where there is a plan check, that nothing is read when the plan refuses.
- The in-app prompt version (`IN_APP_PROMPT_VERSION`) goes up with any change to the prompt or the tool list, so feedback can be compared by version.

The chat's three core transactions (purchase order, goods receipt, goods issue) have a database-backed spec, `test/assistant-po-gr-gi.e2e-spec.ts`: a PO leaves stock alone, a GR adds stock only when its posting is approved, a GI lowers it and is refused with nothing changed when there is not enough, and a double approval makes one document.

## The golden questions

`apps/api/src/modules/agent-platform/ai/golden/` holds made-up questions with fixed tool answers, so a reply is scored by exact checks: the figures from the data are in it, an invented figure is not, the right tool was called with the right arguments, and a question missing a detail (GST with no period) is asked about, not guessed. CI checks the cases and the scoring with scripted answers (`golden.spec.ts`). To score the real model, with the chat provider in `apps/api/.env`:

    npm run ai:eval:chat --workspace=api
    npm run ai:eval:chat --workspace=api -- --model <id> --case dues-overdue --runs 3

It costs a few cents and reads no company data. Run it before and after any change to the prompt, a tool description or the model, and compare. A new read tool adds a case or two.
