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

Not handled yet: expense slips (the chat says where they are entered: Cash expense or Supplier bills), journal entries (accounting stays in Accounting), point of
sale bills, users and settings.

## Money: asking a customer, and payment notes

- `ask_for_payment` (`ai/tools/write/collections-write-tools.service.ts`) drafts one email about one invoice and sends it through
  `CollectionsService.requestPayment`, as the page of the invoice does. Right, module and plan are asked when it is offered, when it drafts
  and when it is approved.
- The approval sends what was shown, or nothing: another open amount, another address or a request that somebody else sent
  since is refused in the service (`RequestAsSeen`).
- `CollectionsService.mayNotAsk` refuses an address that bounced and a customer who said stop, in the chat and on the page.
- An address, and "this is another payment", are taken only from what stands in the chat (`AgentToolContext.said`), not from the model's word.
- A payment note (a receipt, a cheque, a UPI slip) only fills in a draft. Who paid whom comes from the paper; when it does not say, the person is
  asked. `write/payment-match.ts` finds the bill: its number, else the exact open amount, else the only open bill, else a question.
- The same reference on a payment that stands stops the draft, and is looked for once more at the approval.
- A number of 13 to 19 digits can be a card's: it goes into no reference and no text for the model.

## Reliability and recovery contract

- Approval is bound to the exact stored JSON payload. Before approval or retry, the task service rechecks ownership,
  current permissions, AI feature flags, business modules and every operation shop (`shopId`, `fromShopId`, `toShopId`
  and a reading draft's `shop.id`). Shop-scoped execution carries the equivalent route permissions.
- A failed step is not automatically evidence that nothing changed. Only `PreCommitTaskStepError` explicitly marks a
  known pre-commit failure. Other runner errors, verifier failures, completion-persistence failures and timeouts record
  an unknown outcome and block blind retry until the related records are reconciled.
- `AI_TOOL_TIMEOUT_MS` and `AI_TASK_STEP_TIMEOUT_MS` bound waiting, not the underlying handler or database operation.
  Cancellation is cooperative; late work may finish and must be reconciled. Multi-step execution resumes from verified
  completed steps; it is not a generic rollback or compensation protocol.
- Tasks retain their originating turn and, where applicable, document-reading ID. Readings retain original-input hashes,
  derivation kind and source-message lineage. Conversation summaries have source provenance and optimistic versions,
  are invalidated on deletion or ownership transfer, and enter later prompts only as untrusted derived memory.
- Cached answers are activated only after the same answer hash earns the existing sightings threshold. Cache lookup,
  learning and promotion use the same behavior-context hash; tenant isolation remains enforced by company and RLS.
  Promotion preserves source rows and their ancestry.
- Agent outcome metrics use bounded labels. The offline manifest gate is
  `npm run check:agent-slo -- --input <manifest.json> --requirements <requirements.json>`; thresholds and evidence are
  supplied by the caller, and a missing denominator fails rather than inventing a rate.

### Operational limits

- Exactly-once external effects are not assumed. Each runner still needs its service-level idempotency or outcome lookup;
  lookup failures cannot be treated as absence, and an irreversible email, payment, deletion or physical action cannot be
  undone by task rollback.
- Unknown or interrupted `RUNNING` work requires reconciliation. Do not mark it successful or automatically rerun it
  merely because a process restarted.
- Apply the reliability migration and run database-backed approval, tenant-isolation and recovery tests in staging before
  release. Live model quality, paid vision evaluation and Meta/WhatsApp delivery are separate evidence gates; offline
  control tests do not establish them.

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

Three sets run beside it: `--set phone` (where things are in the phone app), `--set language` (ten questions in Tamil and ten in Hindi, also with `--channel whatsapp`) and `--set customer`. The last lines of a run say how often the model had to be asked once more and why. `language` above one in twenty means that the rule in the prompt needs work, not the check.

## The words of the phone app

The website and the phone app share one chat, but not one way around. `assistant/phone-wording.ts` holds what is said differently on the phone (the how-to paragraph of the prompt, the answer to "help", where the rest of a list is), and `free-answers/howto.ts` has a second text for the phone beside each ready answer. `howto-phone.spec.ts` reads the phone's own lists of pages and jobs and fails when an answer names a button that is not there: change the answer with the button. Answers reach older versions of the app too, so they name the buttons of Home and the lists, never the tab a list stands under.

Stored answers of the two are kept apart (`AnswerCacheService.contextHash`), and the usage rows of the phone carry the prompt version with `+p`.

## Spoken questions

`POST /assistant/voice` turns a short WAV recording of the phone app into words, for the person to check and send (`voice/voice-question.service.ts`). It is off until `SPEECH_APP_ENABLED=true`, and needs the speech service of the WhatsApp voice notes. `GET /assistant/status` says with `hearsVoice` whether the app may offer it. The sound is never stored, and no log holds the words.

## The WhatsApp assistant's prompt and golden questions

WhatsApp and the web chat share the tool registry (so every read tool, the store-name-to-id step and the length cut of a long list apply to both), but each has its own prompt: `DEFAULT_SYSTEM_PROMPT` for WhatsApp (version `WHATSAPP_PROMPT_VERSION`, recorded on its usage rows) and `IN_APP_SYSTEM_PROMPT` for the panel. The rules both need (which tool for which question, a cut list is never the whole list, ask for a missing GST period, a store argument is an id, drafting from low stock, a goods issue line is complete, never write a tool call as text) are constants in `ai-orchestrator.service.ts` used by both prompts. Change one there and both get it.

What is WhatsApp's own: replies in the person's language and script, short typed messages ("pen stock", "dues") are questions to look up and not a menu, a misspelt name is searched for before it is called missing, one line after a draft (the app adds the draft's details below it from the stored task, so the model must not repeat them), and payments are only in the app (they need a fingerprint check, so they are not offered on WhatsApp).

`whatsAppSystemPrompt()` builds the prompt of a turn (company prompt or ours, the security rules, the date, the summary, the draft waiting for a decision) and is used by the live turn and by the golden runner, so the set tests the prompt that is really sent.

`ai/golden/whatsapp-cases.ts` holds the WhatsApp questions: Hinglish, Tamil and Hindi, a misspelt product, an edit to the waiting draft ("quantity 80 kar do" must come back as one full corrected draft), a payment request, a prompt-leak attempt, and a limit on the length of each reply. Run them, together with the web questions that need no page, with `npm run ai:eval:chat --workspace=api -- --channel whatsapp --runs 3`. A run is noisy by about three questions, so judge a change by `--runs 3`, not one run.

## How a WhatsApp message becomes a draft

The model only has to understand what a person wants. Everything it could get wrong is done in code:

| What | Where |
|---|---|
| Finding a product: code, barcode, a name learned before, plurals, word order, spelling, Tamil | `common/matching/name-matching.ts`, through `ProductFinderService` |
| Finding a customer or supplier | `matchParty` in the same file, through `PartyFinderService` |
| Figures and dates as they are written ("10 pcs", "₹45/kg", "28.12.26") | `ai/tools/said-values.ts` |
| Units: "500 g" of a product kept in KG, "2 Box", "கிலோ" | `modules/units/stock-unit.ts`, `unit-words.ts` (goods issues: `toStockIssueLines`, strict) |
| A whole order, receipt or issue list pasted as text | `reading/pasted-document.ts`: drafted with no AI call |
| An order with a product that is not surely known | kept as a list draft (`TypedReadingService.draftOpen`); each open line is a question to tap, or a code to type |
| A name the person corrected | kept on approval (`LearnedNamesService`), known the next time |

Rules to keep:

- A tool that cannot go on throws `ToolRefusal` with words for the person. Any other error reaches the model as "An internal error", so it cannot ask for what is missing.
- A tool never asks about one line at a time: `readLines` reads them all first.
- Every quantity goes through `inStockUnit` before it is saved. The document services take a unit they do not know as the product's own, so "500 g" would be 500 KG. Where only the person knows ("2 Box" with no box set up), ask how many are in one.
- A list draft keeps what was written and is worked out again on every change (`settleUnits`), so quantity, unit and rate always go together. A record kept in stock units takes `stockQuantity` and `stockRate`.
- A test of a new document approves it and reads the saved quantity and money back (`test/whatsapp-quantities.e2e-spec.ts`): a right-looking draft is not enough.
- "ok" approves only as an answer to the draft itself, and never a draft that changed after it was sent.
- Names in other letters ("ब्लू पेन", "kadugu") are matched by their sound (`common/matching/sound.ts`), without vowels: a likeness. It is told to the model as what may be meant, and the draft says "Read by sound, please check".
- One chat has one draft. A second one in the same turn is refused (`ai/second-draft.ts`), and the app itself says that a part of the message is not drafted.
- What the model must not do is checked by what it did (`runWithDraftGuard`: nothing looked up, a product on file not shown), not only by its words, which come in any language.
- An invoice made in chat has items: it is worked out by `InvoicesService.preview`, and its total is sent with it, so what is approved is what is issued. A total alone prints an empty line and has no GST.
- Replies are short. What every draft repeats (a second heading, how to approve, today's date) is taken out in one place, `conversation/short-reply.ts`; do not add such lines per tool.
- Never make up an expiry date. Only products marked as needing one are asked about.
- Never pick another size or colour. The matcher suggests it; a person takes it.
- What the message names is looked up before the model is asked (`productsNote`), and the assistant's earlier failures are left out of the history and the summary (`withoutFailures`): a model that reads them repeats them.
- A reply that says a product is not there, with nothing looked up, is asked again, then answered by the app.
- A figure about the business (`ai/data-figures.ts`), however small, has to stand in a tool's answer, in the chat, in the message or in what the prompt holds of this business (`TurnCheck.facts`). The numbers in the prompt's rules are no source. A sum, a difference, a share, a part of a list, a rounding and the days since a date count as looked up (`partsOf`, `isWorkedOut`): add a true answer to `draft-guard.spec.ts` when one is asked about twice. What is made up twice is replaced by "I could not look that up".
- A short message that names another shop, period, customer, supplier or product than the turn before (`ai/follow-up.ts`) needs a new look: the figures of the last answer are not its own. Add the words of a period, or of pointing at a page, there and with an example in every language.
- Where the second question needs a look (another shop, month or customer, a made-up figure, a product not looked for, the record of the page), its first call has to be a tool call (`mustUseTool`: `tool_choice: "required"` on the compatible endpoints). A model that refuses the field gets the same call without it, and the log says so once. Not where a draft is wanted: there a question back can be right. The note names the shop, the name on file or the dates, and the tool when the earlier question tells it (`toolOf`).
- "The draft is on your screen" is no answer to a change, and not true when none waits (`saysDraftStands`). What the app puts into the chat in place of an answer (`LEFT_OUT`) is worded so that it cannot be one, and is caught when it is repeated.
- A reply that asks for what stands in the waiting draft, in the message or on the page is asked again with exactly that. Nothing of this happens once a tool has drafted.
- "Start fresh" closes the conversation. Nothing before it is read again.
- Confirming a purchase order and recording a payment ask for a fingerprint in the app. WhatsApp explains that and never does it.

`test/whatsapp-*.e2e-spec.ts` run messages as shopkeepers write them through the real tools and a real database (`test/whatsapp-cases/`, all made up). `npm run test:aws -- --real-ai` sends whole messages to the real model, which costs money. When a person reports a message that went wrong, add its shape there first, never its real names or prices.
