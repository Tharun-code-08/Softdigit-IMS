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

Not handled yet: expense slips (there is no expense record), journal entries (accounting stays in Accounting), point of
sale bills, users and settings.
