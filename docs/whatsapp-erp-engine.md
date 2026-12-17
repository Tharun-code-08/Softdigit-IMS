# WhatsApp ERP: the shared workflow engine and its transaction model

Written 2026-12-16. Scope set by the user the same day: Softdigit IMS must be operable end to end from WhatsApp (products, purchase orders, goods receipts, supplier bills, sales orders, invoices, document retrieval, inventory, reports), with no "continue on the website" step for those tasks. This document is the design step that comes before building any single form. It supersedes the phase list in the 2026-12-16 chat; it builds on `docs/whatsapp-flow-plan.md` and `docs/chat-actions.md`.

Status of the work: Phase 0 (tool-call text leaking into replies, "update storage to main") is done (`f061be7`). Phase 1 (menu, lists, documents as PDF in chat) is done, section 14. Phase 2 (the Flow framework and the Add Product form) is built, section 15. Phase 3 (the form framework and the Edit Product form) is built, section 16. Phase 4 (the purchase order form, and the PO's PDF after Approve) is built, section 17. Phase 5 (goods receipt form, the receipt's PDF, and posting to stock as a second approval) is built, section 18; supplier bill intake and reconciliation are not. Phase 6 (sales order form, its PDF, stock on the draft) is built, section 19. Phase 7 (confirm an order, invoice it or invoice a customer directly, the invoice's PDF, payment status) is built, section 20. Phase 8 (stock transfer and its posting, write-off, stock count, customer and supplier returns) is built, section 21. Phase 9 (reports polish, WhatsApp activity view) is built, section 22, which also checks the programme against section 12. Filling in only the missing details of any draft is built, section 23. None of the forms has been run against Meta or a phone.

## 1. What exists (checked in the code, not assumed)

| Piece | Where | What it already gives us |
|---|---|---|
| Transaction state machine | `AgentTask` / `AgentTaskStep` (`schema.prisma`), `tasks/task-flow.service.ts`, `task-executor.service.ts` | `DRAFT` -> `WAITING_APPROVAL` -> `RUNNING` -> `COMPLETED` / `FAILED` / `CANCELLED`; approve moves the task to `RUNNING` exactly once; permission re-checked at approval; expiry; blockers stop approval; per-step idempotency; `retry` after a partial failure |
| Versioned, editable drafts | `reading/reading-draft.ts`, `reading-draft.service.ts` | Pure-code drafts with a `version`, named edit operations, `blockers`, a summary, a web review table. Covers 11 actions: purchase order, sales order, quotation, add products, stock count, opening stock, price change, customer return, delivery note, supplier return, supplier bill. Typed or spoken lists use the same code |
| Selections the draft needs | `DraftAsk` (`reading-draft.ts:20`) | Approver, linked document, storage location, reason: question, options, chosen value. Today only shown as "(not chosen)" text |
| One-shot write tools | `ai/tools/write/*` | create/update/remove product, supplier, customer, PO, SO, invoice, goods receipt, receive PO, goods issue, write-off, stock transfer. These drafts are a payload, not versioned and not editable by operations |
| Read tools | `ai/tools/read/read-tools.service.ts` | stock, product search, barcode, low stock, sales overview, top selling, reorder advice, warehouses, suppliers, customers, list POs / SOs / invoices |
| PDF rendering | `common/pdf/document-pdf.service.ts` | Purchase order, invoice, sales order, supplier bill, supplier payment, payment receipt, goods receipt, goods issue, goods return. Each has a per-user variant that checks access (`assertDocumentAccess`) |
| Sending a document on WhatsApp | `whatsapp-business/document-whatsapp.service.ts` | PDF plus approved template, on the workspace's own number, for customer documents only (invoice, receipt, sales order, quotation). Queued, retried, every attempt recorded |
| Inbound handling | `channels/whatsapp/whatsapp-webhook.controller.ts` | Text, button taps, photos, files, voice notes. Downloads media safely. Documents engine (`whatsapp-intake`) claims list/button replies with its own id format |
| Send queue | `conversation/whatsapp-outbox.service.ts` | Text and reply-button messages, split to WhatsApp limits |
| Money is app-only | `stepUp: true` on payment tools, `TASK_REPLIES.approveInApp` | A WhatsApp tap never approves a payment |
| Spreadsheet import | `conversation.service.ts` (`Ready to add`) | Bulk product import from an uploaded file already works |

## 2. What is missing

1. **Sending**: the platform-number adapter has no list message, no Flow message, and no document send (upload to Meta's media endpoint, then a `document` message). The outbox has two message types.
2. **Receiving**: the assistant's webhook ignores list picks and submitted forms (`nfm_reply`).
3. **Forms**: nothing hosts Meta's encrypted Flow data endpoint; no session ties a form to a person and a draft.
4. **One draft model**: only the 11 reading actions can be edited by structured operations. Goods receipt, invoice, single product, stock transfer, goods issue are one-shot payloads. A form submit needs "apply these values to that draft at that version".
5. **Missing fields** on the reading draft for the new workflows: per line batch, expiry, discount, received / damaged / short quantities; per document payment terms, delivery date and delivery details.
6. **Menu**: only a quick-reply set exists. No permission-aware main menu.
7. **Retrieval**: nothing turns "last PO" or "invoice for Kumar" into one record and sends its PDF.
8. **Reconciliation**: nothing compares a supplier bill with its PO and goods receipt.

## 3. The engine: five layers, one rule

Rule: **forms and menus only fill, show and send drafts; every record is still created by the same service the web page calls, after an approve.** The form never writes records.

```
 WhatsApp                    Engine                                   Existing
 -----------------------------------------------------------------------------------
 Menu / list / button   ->   1 Interaction   (what to show next)
 Flow form / photo      ->   2 Session       (who, which draft, which version, expiry)
 voice / text           ->   3 Draft         (DocumentDraftSpec: build, edit, blockers, summary)
                             4 Execution     ->  TaskFlowService.approveAs -> executor -> ERP services
 PDF in chat            <-   5 Delivery      <-  DocumentPdfService (per-user, access-checked)
```

1. **Interaction.** A deterministic router. The main menu is a WhatsApp list message: your eight sections fit (a list holds 10 rows; a row title is 24 characters). A row opens a second list (Products -> Add, Edit, Search) or a form. Only rows the person may use are shown (permission and `ModuleAccessService.assertEnabled`; chat does not pass through route guards, see `chat-actions.md`). This path calls no AI model, so it costs no AI allowance. The AI stays for reading photos and voice and for free questions.
2. **Session.** One row per open form (section 4). It is the only proof of who is filling a form.
3. **Draft.** A `DocumentDraftSpec` interface (section 5). The 11 reading actions are wrapped as one adapter, not rewritten. New specs for goods receipt, invoice, single product, transfer.
4. **Execution.** Unchanged: `AgentTask`, approve, executor, verifier.
5. **Delivery.** `sendDocument` on the adapter. The PDF is rendered by the existing per-user renderer after an access check. The AI model never touches the bytes: it may only propose `send_document { kind, id }`, which the server validates.

## 4. Transaction state model

Two small machines that point at each other. The first already exists.

**AgentTask (unchanged)**: `DRAFT -> WAITING_APPROVAL -> RUNNING -> COMPLETED | FAILED | CANCELLED`, expiry 48 hours for list drafts.

**WhatsAppFlowSession (new table)**: `OPEN -> SUBMITTED | EXPIRED | CANCELLED`

| Column | Purpose |
|---|---|
| `id` | Primary key |
| `tokenHash` (unique) | SHA-256 of the random `flow_token`. The token itself goes only to Meta and the phone, never stored |
| `companyId`, `userId`, `linkId`, `conversationId` | Who the form belongs to. Never read from the form |
| `flowKey` | Form and version, e.g. `add_product@1` |
| `taskId`, `draftVersion` | The draft being filled and the version the form was opened on |
| `screen`, `cart` (json) | Screen position and the running item list of a multi-item form. A convenience copy: the draft is the truth |
| `status`, `expiresAt`, `submittedAt` | Lifecycle. Expiry about 30 minutes; index on `(status, expiresAt)` for cleanup |

Rules:

- **Single use**: submit is `UPDATE ... SET status='SUBMITTED' WHERE id=? AND status='OPEN'`; zero rows means a duplicate delivery, which is ignored.
- **Stale form**: the submit applies its values with `drafts.edit(user, task, edits, draftVersion)`. A newer draft version raises the existing `ConflictException`, answered "That form is out of date, open it again". No overwrite.
- **Identity**: the endpoint finds the session by `tokenHash`, loads the linked user with `LinkService.buildRequestUser`, and runs every option lookup and every edit as that user, inside their shop scope. A company id or record id sent by the form is never trusted: each chosen id is re-checked to belong to the person's company and accessible shop (otherwise an edited request could pick another company's supplier, an IDOR).
- **Submit saves the draft and shows the summary with Approve / Cancel.** It does not approve. One approval path, one audit trail.

**Multi-item documents (PO, GR, SO, invoice).** Meta forms have no repeating table of rows. The pattern: the session keeps the draft; each "Add item" screen exchange reads and writes the draft's lines and returns the running summary ("3 items, Rs 12,400") with buttons "Add another" and "Done". Product choice is search-and-select (type part of a name, the endpoint returns the top matches), never the whole catalog, because a dropdown holds 200 options. Beyond about 30 lines a person should use a photo, voice or spreadsheet instead; the review table on the website stays available but is never required.

## 5. The draft interface

*Revised in sections 16 and 17: this interface is still not built. Phase 4's purchase order form reused the reading draft as it is, so it did not need one either. The first draft of a genuinely different shape is the goods receipt (Phase 5): it is designed there, against that.*

```ts
interface DocumentDraftSpec<D> {
  kind: string;                                   // 'goods_receipt', 'invoice', ...
  build(user, seed): Promise<D>;                  // from the AI's reading, a form, or a menu choice
  applyEdits(draft: D, edits: DraftEdit[]): D;    // pure; raises version; throws DraftEditError
  blockers(draft: D): DraftBlocker[];             // what stops approval, in words
  summary(draft: D): string;                      // exactly what the person approves
  toRunnerPayload(draft: D): unknown;             // validated by the same DTO the page uses (validateAsDto)
  options(user, source: OptionSource, q?): Promise<Option[]>;   // dropdown data, always as that user
}
```

The existing reading draft is the first implementation (adapter). Goods receipt, invoice, single product and transfer are added one per phase. Recommendation: do **not** generalise `ReadingDraft` itself (about 1,450 lines with its own tests); put the interface above it.

## 6. Each workflow against the code

| Workflow | Exists | To build |
|---|---|---|
| Product add / edit / search | `create_product`, `update_product`, `search_products`, `barcode_lookup`, spreadsheet import | Product spec; Add and Edit forms; storage location dependent on warehouse. Photo upload: attach to a product (needs a product-image home, to check) |
| Purchase order | Reading draft `purchase_order` (typed, spoken, photo); `create_purchase_order`; PO PDF | Items loop form; delivery date header; "send PDF" in chat |
| Goods receipt | `create_goods_receipt`, `receive_purchase_order`, GR PDF | GR spec with received / damaged / short, batch, expiry. **A GR is created as DRAFT and stock moves only on `post`** (`goods-receipts.service.ts:534`). Recommendation: a second, separate "Post receipt" card in WhatsApp, with its own permission check, since posting moves stock |
| Supplier bill intake | Reading draft `supplier_bill`, bill PDF | Match against PO and GR and list discrepancies (new logic); attach the original file to the bill (storage and retention to decide) |
| Sales order | Reading draft `sales_order`; `create_sales_order`; SO PDF | Items loop with live stock per line; discount; delivery details |
| Invoice | `create_invoice`; invoice PDF; customer WhatsApp sending already exists on the shop's number | From SO or direct; payment terms; PDF into the chat |
| Retrieval | `list_purchase_orders`, `list_sales_orders`, `list_invoices`; PDFs | `find_document`: resolves kind + number / customer / date / latest to one record the person may see, then `send_document` |
| Inventory | transfer, write-off, goods issue, stock count, returns | Transfer and write-off specs; count and returns already reading drafts |
| Reports | `sales_overview`, `top_selling`, `low_stock`, `reorder_advice` | Deterministic report buttons from the menu (no AI call) |

## 7. Where "everything inside WhatsApp" has a real limit

These need a decision, not an assumption.

1. **Payments (customer and supplier) stay app-only.** A WhatsApp tap on an unlocked or shared phone is the weakest control for moving money; the code deliberately refuses it (`stepUp`). Reading payment status and history from WhatsApp is fine. A transaction PIN inside a form could be designed later; it is a security design of its own.
2. **Sending a PO to the supplier.** `DocumentWhatsAppService` serves customer documents only, on a workspace's own number (Pro and Plus), through Meta-approved templates, and outside the 24-hour window only a template may be sent. A supplier PO is a new document kind with a new template per workspace. Step one is cheaper and works on every plan: send the PO PDF to the person in their chat, within the window they just opened, for them to forward. Step two is the direct supplier send.
3. **Onboarding and administration** (linking a phone, users and roles, accounting setup, plan, Meta template and number setup) stay on the website. The scope is operations, not administration.
4. **Document size and the 24-hour window.** Everything the person asks for is inside the window they just opened, so PDFs can be sent as plain document messages. Scheduled sends outside it need templates (existing rule).

## 8. Meta's side: what is verified and what is not

Meta's own documentation was read on 2026-12-16 (the Flows guides: components, Flow JSON, sending a Flow, the Flows API, endpoint implementation, webhooks, best practices, versioning and the change log). Status of each claim:

| Claim | Status |
|---|---|
| A Flow screen holds at most 50 components; a dropdown 200 options (100 with images); labels of TextInput and Dropdown 20 characters, option titles 30, helper text 80, headings 80, Footer label 35 | **Verified** in Meta's component guide. Enforced by `flows/flow-json-limits.ts` and its spec |
| Flows work on WhatsApp Web from December 2025 | **Verified** in Meta's change log (11 November 2025 release) |
| Flow JSON 7.3 is recommended for publishing and sending; 6.0 or later is needed for `update_data` | **Verified** (versioning and change log) |
| A Flow can be sent without any endpoint: `flow_action: navigate` with the first screen's `data` in the message; the answer comes back as an `nfm_reply` webhook message whose `response_json` holds the `flow_token` and the values | **Verified** (sending a Flow; webhooks guide). Meta itself recommends endpoint-free Flows where live data is not needed while the form is open |
| A dropdown option can carry an `update_data` action, which repopulates another dropdown on the same screen (Meta's example: country, then state, then pincode) | **Verified** (Flow JSON guide) |
| `flow_action_payload.data` is a JSON object serialized as a string | **As documented** (table and sample in Meta's guide). Some third-party examples send an object; the documented form is used |
| A Flow is created as a draft, JSON is uploaded as `flow.json` (`asset_type=FLOW_JSON`), Meta returns validation errors, and `publish` needs none left and a verified business | **Verified** (Flows API) |
| Endpoint requests are RSA-OAEP + AES-GCM encrypted, with a health check and a 10-second limit; `data_api_version` 4.0 adds security | **Verified**, and **not needed**: the form has no endpoint (section 15) |
| List message: 10 rows in all, 24-character titles, 72-character descriptions | Search snippets quoting Meta's docs (Phase 1); not read on Meta's own page |
| Media picked in a Flow (PhotoPicker, DocumentPicker) arrives as encrypted CDN links | Not checked. Matters for bill photos (Phase 5) |
| Current pricing for Flow and document messages | Not checked |
| How the form behaves on a real phone: an empty `init-value` on a dropdown, a hidden dropdown's value in `complete`, `update_data` timing | **Not verified**: only a phone shows it. See section 15 |

## 9. Security rules for the whole programme

- Random, single-use, expiring session tokens; hash at rest; bound to company, user, conversation, draft version.
- Every option list and edit runs as the linked user; ids from the form are re-verified; no company id from the client.
- Permissions, module switches and plan limits are re-checked at approval (existing), including `payload.requires`.
- Text typed into a form is data. It is validated like any typed field and never passed to the AI as an instruction. Text read from a photo stays content, never instructions (existing rule).
- Forms without an endpoint need no key pair. If a later form needs live data it gets an endpoint, whose private key lives in the secret vault or environment, never in the repository; its public key is registered with Meta.
- Uploaded bills: type and size checked, stored against the company and the transaction, deleted with the draft or its retention rule.
- Audit: every approved draft already writes the audit log; forms add a "filled via WhatsApp form" note to the draft, visible in web chat history.

## 10. Roadmap (reordered by what the code showed)

Sizes are relative (S, M, L), not time. Each phase ends with its end-to-end tests before the next starts.

| Phase | Deliverable | Size | Needs Meta setup |
|---|---|---|---|
| 0 | Tool-call text never sent; storage-location wording. **Done**, `f061be7` | S | no |
| 1 | Engine core, no forms: adapter `sendList` and `sendDocument`; outbox types; list-pick handling; permission-aware main menu; deterministic report items; **document retrieval as PDF in chat**; 24-hour window tracking. **Done**, section 14 | M | no |
| 2 | Flow framework: session table and migration; option sources; publish script and a check of Meta's limits; `nfm_reply` handling; **Add Product** form as the first form. **Built**, section 15. No endpoint was needed | L | yes |
| 3 | Form framework extracted from Add Product (registry, handlers); **Edit Product** form with product search. **Built**, section 16. The `DocumentDraftSpec` over reading drafts and the extra line and header fields moved to Phase 4, where the purchase-order form consumes them | M | yes (a second Flow) |
| 4 | Purchase order form and the PO's PDF in chat after Approve. **Built**, section 17: header as dropdowns, items as one line-per-item text box (a Meta form has no repeating rows, and live product search needs an endpoint). Sending the PO to the supplier stays a later, separate step | M | yes (a third Flow) |
| 5 | Goods receipt form, the receipt's PDF after Approve, and a separate "Post to stock" approval. **Built**, section 18. Supplier bill intake and PO / GR reconciliation are **not built** (the existing photo to supplier-bill draft is unchanged) | L | yes (a fourth Flow) |
| 6 | Sales order form, the SO's PDF after Approve, and what is in stock shown on the draft. **Built**, section 19. "Live" means read when the draft is made, not while the form is open (that would need an endpoint) | M | yes (a fifth Flow) |
| 7 | Confirm a sales order; invoice from a sales order or direct; the invoice's PDF after Approve; payment status and history (read only). **Built**, section 20. Payments are not recorded from WhatsApp | M | yes (a sixth Flow) |
| 8 | Inventory forms: stock transfer (with a separate Post), write-off, stock count, customer return, supplier return. **Built**, section 21 | M | yes (five more Flows) |
| 9 | Reports menu polish; usage and failure view for the new paths. **Built**, section 22: an API endpoint and a typed "whatsapp activity" reply for administrators. There is no web dashboard page | S | no |

Why retrieval moved up: the PDF renderers and access checks already exist, so "send me invoice 42" is a small step that gives owners value before any form exists, and it builds the document-send capability the later phases need.

## 11. Tests

- Unit: each draft spec (build, edits, blockers, summary, runner payload); session lifecycle (single use, expiry, stale version); option sources respect the user's shop scope; menu shows only permitted rows.
- Security: a person cannot open, submit or list options for another person's or company's session; a replayed submit is ignored; an expired or wrong token is refused; the endpoint rejects an unsigned or un-decryptable body.
- End to end against a real database (Meta stubbed): the full cycle in section 12, per phase as it lands, through the same approve path as today.
- A real phone test by the user after each release, with a short script (Android, iOS, WhatsApp Web).

## 12. Definition of done

A shop owner, from WhatsApp only: creates a product; creates a PO and gets its PDF; receives goods against it (draft, then post); uploads the supplier bill and sees discrepancies; creates a sales order; generates an invoice and gets the PDF; retrieves any earlier document; checks stock and reports. The exceptions in section 7 are named in the product, not hidden.

## 13. Decisions needed from the user

1. Payments: keep them app-only for now (recommended) or design an in-WhatsApp second factor.
2. Goods receipt: allow "Post receipt" in WhatsApp as a second, separate approval (recommended).
3. PO to supplier: PDF to the person first (recommended), supplier send as a later phase.
4. Meta: allow `developers.facebook.com` here so section 8 can be verified, and confirm Flows are enabled on the platform number, before Phase 2.
5. Order: Phase 1 first (retrieval and menu, no Meta setup), then Phase 2.

## 14. Phase 1 as built (2026-12-16)

What a person can do now, with no AI call and no Meta Flow setup:

- Say hi, help or menu: the greeting (or help text) arrives with a WhatsApp list of the eight sections. A row opens a submenu of at most nine actions plus a way back. Rows appear only when the account can use them (assistant tool permission, a permission, or the right to read that document kind with its module switched on), and a tapped row is checked again, so an old menu cannot give back what was taken away.
- Reports rows (snapshot, today's sales, sales this week, low stock, overdue, unpaid) reuse the existing free answers. They are answered even while a draft is waiting, and the draft keeps waiting.
- Documents as PDF: "Last invoice", "Outstanding invoices" (oldest due first, with the total owed), recent lists, or typed "send invoice 42", "send the last PO", "send the sales order for Kumar Stores". One match is sent; several are offered as a list. Kinds: purchase order, goods receipt, supplier bill, sales order, invoice, payment receipt.
- A bare number matches by figure ("42" is INV-00042, not INV-00142). A bare "bill" is not understood (invoice or supplier bill?). "send invoice to Kumar" is not a request (recipient, not customer): it goes to the assistant.

How it is built:

- `channels/channel-adapter.interface.ts`: `ListChoice`, `DocumentReply`, and `OutboundReply.list` / `.document`.
- `whatsapp.adapter.ts`: `sendList` (Meta's limits applied) and `sendDocument` (upload to the number's media store, then a `document` message).
- `whatsapp-outbox.service.ts` and `conversation.processor.ts`: `send-list` and `send-document` jobs. A document stores only which record it is: the PDF is made when it is sent, as the linked person (`DocumentPdfService.renderPdf`, which checks access), so nothing is stored and access is checked at that moment. A person who may not open it, or a record that is gone, gets a one-line reason, and the job is not retried.
- `conversation/whatsapp-window.ts`: Meta's 24-hour window rule, now shared by the notification job and the new sends.
- Webhook: `list_reply` is delivered like a button tap. Ids are `m:` (menu), `a:` (row), `d:` (document pick); none can be the documents engine's `wi:` ids.
- `menu/`: `menu-definition.ts` (the menu as data, checked by a spec against Meta's limits), `document-request.ts` (typed requests, number matching), `document-finder.service.ts` (shop-scoped lookups, never reads document contents), `menu.service.ts`.
- `conversation.service.ts`: the menu is tried after the AI-off check and the alert and usage commands, before waiting-draft handling. Menu ids and document requests are never taken as the caption of photos waiting to be read.

Where Phase 1 differs from section 10, and what is still open:

1. **No AI tool `send_document` yet.** Typed requests and the menu cover retrieval without a model call. A tool would let the assistant act on looser wording ("can you send Kumar's last bill"); it adds to every turn's prompt, so it waits until the forms exist.
2. **"Create" rows hand over to the assistant.** "Create a PO / sales order / invoice", "Add a product", "Receive goods", "Transfer stock" and "Write off stock" carry on as the typed sentence, so the assistant still asks questions in chat. They are replaced by forms in Phases 2 to 8. While a draft is waiting, such a row shows the waiting draft instead of starting a second one.
3. **Menu taps are stored in the chat history as their ids** (`m:reports`), as button taps already were. Showing the row's title in the web history is a small follow-up.
4. **Not exercised against Meta.** The adapter calls are tested with Meta stubbed; a real phone test is still needed (a list with 10 rows, a PDF document message, the document caption). Meta's list and document limits come from search snippets of Meta's docs, not from Meta's own pages (section 8).
5. **Sending needs the 24-hour window.** It always is open when a person has just asked, but a scheduled or web-triggered send of a list or document would fail clearly (not retried) when it is closed.

## 15. Phase 2 as built (2026-12-16): the Flow framework and the Add Product form

**The main finding: no encrypted endpoint.** Section 3 planned a public endpoint that decrypts Meta's requests and serves option lists. Reading Meta's guides showed it is not needed for this form: the options are put into the message when it is sent, a dropdown option carries the list that depends on it (`update_data`), and the answer arrives as an ordinary webhook message. So there is no public endpoint, no key pair, no 10-second limit to meet, and no crypto to get wrong. A form that needs live data while it is open (for example product search) would add an endpoint later, for that screen only.

What a person experiences, once the Flow is published and its id is set:

1. Menu, Products, **Add a product**: "I'll open a short form..." with an **Add product** button.
2. The form: product name, category, brand, unit, selling and purchase price, GST rate, HSN code, warehouse, storage location, opening stock. Category, unit, GST rate and warehouse are dropdowns over the company's own records, filled from what that person may use. Choosing a warehouse fills the storage location dropdown with that warehouse's locations: with several it is shown and required; with one it is used without asking; with none it is hidden.
3. Tapping **Review product** sends the form back. The chat then shows the usual draft with **Approve** and **Cancel**. Nothing is created until Approve, by the same code the assistant's product draft uses.
4. If a value is wrong, the person is told every problem at once and gets the form again with their other answers kept.
5. If the Flow is not set up, the person may not add products, or the products module is off, "Add a product" asks in chat as before.

How it is built (`apps/api/src/modules/agent-platform/flows/`):

- `add-product.flow.ts`: the Flow JSON (version 7.3, one terminal screen), and the types of the data sent with it.
- `flow-json-limits.ts`: checks Meta's documented limits and that every `${data.x}` and `${form.x}` reference is declared. Run by the spec and by `npm run whatsapp:flows -- --check`.
- `flow-session.service.ts` and table `whatsapp_flow_sessions` (migration `20270625000000`, with row-level security, owned by `admin` in `table-ownership.ts`): a random single-use token, kept as a SHA-256 hash only. A session is answered once (an atomic update), only by the number it was sent to, within 6 hours; opening a second form cancels the first. A timer expires and purges. Proven on a real Postgres: 1 of 20 simultaneous deliveries of the same answer succeeds, and one company cannot see another's rows.
- `add-product-form.service.ts`: opens the form. Loads the lists as that person (their shops only), builds the data, starts a session, and records the ids it offered.
- `add-product-answer.ts`, `flow-response.ts`, `flow-answer.service.ts`: the answer. Every dropdown value must be one that was offered; then the database is asked again as that person: the warehouse is one they may act in, the storage location is an active one of that warehouse, their permission and the module are checked now. Nothing from the form is trusted.
- Sending: `OutboundReply.flow`, `WhatsAppAdapter.sendFlow`, a `send-flow` job. The token is removed from the stored message once it is sent or has failed.
- Receiving: webhook `nfm_reply` to `ConversationService.handleInboundFlow`, which dedupes on the message id, uses the session up before anything else, and makes the draft inside the person's company. The chat records only that a form was answered, never its values.
- `catalog-write-tools.service.ts`: the product draft now carries a storage location and opening stock (the plant already supported both), and shows warehouse, storage, brand and HSN in its summary. The assistant's own `create_product` tool behaves as before.
- `flow-publisher.ts` and `scripts/whatsapp-flows.ts`: creates or updates the draft Flow at Meta, prints Meta's validation errors, and publishes on request.

What the user has to do (Meta side; nothing here can do it):

1. Set `WHATSAPP_PLATFORM_WABA_ID` and `WHATSAPP_ACCESS_TOKEN` for the script (the platform's WhatsApp Business Account). The business must be verified to publish.
2. `npm run whatsapp:flows --workspace=api` creates the draft and prints its id and any problems Meta finds. Fix those first: this is the first time the JSON meets Meta's own validator.
3. Set `WHATSAPP_FLOW_ADD_PRODUCT_ID` to that id and `WHATSAPP_FLOWS_MODE=draft`, deploy, and try it on a phone with the unpublished version.
4. When it behaves, `npm run whatsapp:flows --workspace=api -- --publish`, then remove `WHATSAPP_FLOWS_MODE`.

A Flow id switches its form on for **every workspace** on that server, in draft mode too. To try forms on a server that others use, set `WHATSAPP_FLOWS_COMPANY_IDS` to the test company's id (comma-separated for several) before setting any Flow id: everyone else is asked in chat as before. Remove it when the forms are ready for all. It limits the forms only, not the menu.
5. Run the migration (`20270625000000_whatsapp_flow_sessions`) as part of the normal release.

Open risks, in order:

1. **The Flow JSON has not met Meta's validator.** It follows Meta's documented structure and passes the documented limits, but Meta's validator is stricter than the published limits. Expect a round or two of fixes from step 2.
2. **Phone behaviour is unverified** (see section 8): an empty starting value on a dropdown, whether a hidden storage dropdown contributes its value (the server does not rely on it: a warehouse's only location is chosen by the server), and how quickly `update_data` repopulates the storage list.
3. **The `data` format** is sent as Meta documents it (a serialized string). If Meta rejects it, the fix is one line in `WhatsAppAdapter.sendFlow`.
4. **Editing after publishing** is allowed (Meta's lifecycle guide): uploading new JSON returns the Flow to Draft, messages already sent keep their old content, and `--publish` publishes it again. For a significant change, raise the `_v1` in the Flow's name in `flow-publisher.ts` to create a new Flow.
5. **Not built yet from section 15's scope:** an Edit button on the product draft that re-opens the form with the draft's values; filling the form from a photo or voice note (the opener already accepts starting values); the web chat history does not show the form step beyond "form answered".

## 16. Phase 3 as built (2026-12-16): the form framework and Edit Product

**A scoping change, on purpose.** Section 10 listed a `DocumentDraftSpec` over the reading drafts and extra line and header fields (batch, expiry, discount, received and damaged quantities, payment terms, delivery details). Reading the code showed nothing consumes them until the purchase-order form in Phase 4: building them now would be guessing at the shape. What had a concrete consumer was the edit-existing-product form from the original scope ("update selling price, purchase price and GST"), and a second form is also what a framework should be extracted from. So Phase 3 extracts the framework from two real forms, and the draft interface waits for its first real consumer.

What a person experiences, once the Edit Product Flow is published and its id is set:

1. Type **edit product basmati rice** (or Products, **Edit a product**, which says how). The person's own products are searched.
2. One match (or one exact code or name) opens the form; several become a list to pick from; none is handed to the assistant as before (so "change the price of sugar to 50" still works as a sentence).
3. The form shows the product's current name, category, brand, selling and purchase price, GST rate, HSN code and status (Active or Inactive). Unit and stock are not editable from here.
4. **Review changes** returns the form. The chat shows the usual update draft listing only what changed, with Approve and Cancel. Nothing changes until Approve.
5. Nothing changed says so, with no draft. A wrong value lists every problem and opens the form again for the same product with the other changes kept.

Design points worth knowing:

- **The product is in the session, never in the form.** The form has no product field, and a product id sent anyway is ignored, so a form cannot be pointed at another product. The product is read as that person (their shops and company) both when the form opens and when it is answered.
- **Changes are measured from what the person saw.** The session keeps the product's values at the moment the form opened (`before`). A form is prefilled, so comparing with the product's values *now* would silently revert any change someone else made while it was open. Instead only fields the person changed from what they saw are drafted, and if one of those fields also moved meanwhile the draft says so. Proven in `edit-product.roundtrip.spec.ts` with the session saved as JSON, as the database does.
- **A brand or HSN code cannot be emptied from here** (the update draft only sets values). It is said in the reply, not silently ignored.

The framework (`flows/flow-form.ts`):

- `FlowFormHandler` and `FlowFormRegistry`: each kind of form registers a handler by key when the app starts, as tools do in the tool registry. A second handler for one key is refused.
- `FlowAnswerService` is now a thin dispatcher: the person must be active, the handler of the session's form key is called, and a failing handler is answered in a line, never an error. `AddProductAnswerHandler` (moved, behaviour unchanged: its tests were moved and still pass) and `EditProductAnswerHandler` are the two handlers.
- Shared pieces: `approvalReply` (a draft with Approve and Cancel), `problemList`, `flow-json-builders.ts` (dropdown, text input and footer builders), the limits checker, the session store and the publisher catalogue. A third form (Phase 4 onward) adds: its Flow JSON and catalogue entry, a form service that opens it, a handler, and a menu action.

Where things are: `edit-product.flow.ts`, `edit-product-form.service.ts`, `edit-product-answer.ts` (the checks and the diff, pure), `edit-product-answer.handler.ts`, `menu/product-request.ts` and the `e:<product id>` pick in `menu/`.

New for the Meta setup (step 2 of section 15 creates both Flows): `WHATSAPP_FLOW_EDIT_PRODUCT_ID`, next to the add-product one. Without it, "edit product ..." goes to the assistant as before.

Same open risks as section 15 (the Flow JSON has not met Meta's validator; phone behaviour is unverified), plus: the Edit Product form starts a dropdown empty when the product has no GST rate or has one the form does not offer, and relies on that working on a phone.

Not built: an **Edit** button on a product draft that reopens the form; editing from a photo or voice note; the web chat history shows only "form answered".

## 17. Phase 4 as built (2026-12-16): the purchase order form and its PDF

**The tradeoff, said plainly.** The plan asked for "add products through product search and selection", with a repeatable add-item step and a running summary. Meta's forms have no repeating rows, and a live product search while the form is open needs an encrypted data endpoint, which Phase 2 deliberately avoided. So the form takes the header as dropdowns (supplier, warehouse) and the items as one text box, a line per item (`Basmati rice 5kg, 10 bags, 380`). The lines then go through the existing typed-list path: matched to the company's products by name, what is not found is said, quantities that were not given are asked for in the chat, and each line can be fixed there ("3 qty 20", "line 2 is Parle-G 100g"). The running summary is the draft the chat shows next. If this proves too loose in real use, per-item search-and-select can be added later as an endpoint-powered screen for that one step; nothing here would be thrown away.

What a person experiences, once the Flow is published and its id is set:

1. Menu, Purchase Orders, **Create a PO** opens a short form: supplier (a dropdown of the company's suppliers, with "Other" and a box to type one that is not listed), warehouse (the person's own chosen), the items (one per line; the helper text shows the shape), and optional remarks.
2. **Review order** returns the form. The chat shows the usual purchase order draft with **Approve**, **Edit** and **Cancel**: lines matched to products, new products flagged, anything unclear asked about. Nothing is created until Approve.
3. After **Approve**, the confirmation arrives first ("Purchase order PO-00042 created..."), then the **PDF of the order as a WhatsApp document**. The PDF is made when it is sent, as that person, with their access checked then. If it cannot be made or the person may not open it, the confirmation has already been sent and nothing is said about the PDF.
4. A wrong value lists every problem and opens the form again with the other answers kept, **the items exactly as typed**.
5. If the Flow is not set up, the person may not create purchase orders, the module is off, or there is no warehouse, "Create a PO" asks in chat as before.

What the form never trusts, and what is looked up again:

- The supplier from the list is read again by id in the person's company, and the name on the draft is the stored one, never what the form carried. A supplier typed under "Other" goes on the draft by name and is added on approval by the existing rule (when the person may add suppliers).
- The warehouse must be one the form offered and one the person may act in, and active.
- The permission to create purchase orders and the module are checked again when the form is answered.

Items are read by `item-lines.ts`, deliberately strict: `name, quantity, rate`, or `name x quantity @ rate`. Anything else on a line stays whole as the name with **no quantity**, so the draft says "the quantity is missing" and the person fixes it; a trailing number ("Rice 5kg 10") is never taken for a quantity, and an "x" inside a word is not a times sign.

The framework earned its keep: the form added its Flow JSON, a form service, an answer check, a handler and a catalogue entry; the menu opens it by key through an opener registry (`FlowFormRegistry.registerOpener`), without knowing about it. "Add a product" and "Create a PO" both open that way now.

The PDF mechanism is general: `OutboundReply.attachment` sends a document after a reply and never instead of it; `TaskFlowService.decide` returns an approval's result; `tasks/task-documents.ts` maps a finished task type to its document (purchase orders only for now; sales orders and invoices are one line each when their forms land, each with its own test).

New setting `WHATSAPP_FLOW_PURCHASE_ORDER_ID`; `npm run whatsapp:flows` creates all three Flows.

Not done: sending the purchase order to the supplier (a new document kind and a Meta-approved template per workspace, Pro and Plus only: section 7); a delivery date (the order has no such field); a printed summary of totals inside the form (the draft shows the figures). Same open risks as sections 15 and 16 (the Flow JSON has not met Meta's validator; phone behaviour is unverified), plus: a TextArea holds 600 characters by default, so about 15 short lines per form; a longer order goes by photo or spreadsheet, or in two forms. The join between the form and the real product matcher is covered by tests with the matcher stubbed; it has not been exercised against a database in this session.

## 18. Phase 5 as built (2026-12-16): receiving goods, and posting them to stock

**Scope, said plainly.** Built: a goods receipt form, the receipt's PDF after Approve, and posting the receipt to stock as its own second approval. **Not built:** supplier bill intake from the form and the PO / goods receipt / bill reconciliation. A photo or PDF of a supplier bill is still read into a supplier-bill draft by the existing path, exactly as before; matching it against what was ordered and received is a separate piece of work that needs its own look at the bill and payables code. Section 10 listed it in this phase; it is moved out rather than half done.

What a person experiences, once the fourth Flow is published and `WHATSAPP_FLOW_RECEIVE_GOODS_ID` is set:

1. Menu, Goods Receipt, **Receive goods** (or typing *receive PO 42*, *receive goods for PO-00042*, *receive goods*). Purchase orders that are confirmed and still have goods left are listed, newest first, with the supplier and how many lines are left. One order (the only one, or the one named) opens its form at once.
2. The form shows the order's lines that still have something to receive, numbered, with the quantity left as the quantity to receive (`1) Basmati rice 5kg, 10`). The person changes each quantity to what arrived (0 or deleting the line receives none), and may add `, batch, expiry date` after it (`2) Sugar 50kg, 3, B7, 31/03/2028`). Above it: a storage location dropdown (the order's warehouse), the supplier's bill or challan number, and remarks.
3. **Review receipt** returns the form. The chat shows the goods receipt draft with **Approve** and **Cancel**. Nothing exists until Approve. A receipt of every line in full is a full receipt; anything less is a partial one, and the rest stays on the order for the next receipt.
4. After **Approve**, the confirmation arrives, then the receipt's **PDF**, and a **Post to stock** button. The receipt is a draft: stock has not changed.
5. **Post to stock** drafts the posting, with the lines and the warehouse, and asks for **Approve** again. Only that approval puts the goods into stock. This is deliberate: it is the existing rule (a receipt is created as a draft and posted separately), kept as two approvals so a mistyped quantity can still be cancelled before it counts as stock. If the person never taps it, the draft stays a draft and can be posted in the app.
6. A wrong value lists every problem and opens the form again with the other answers kept, **the items exactly as typed**.

Why the items are text lines, and how they are matched. Same tradeoff as the purchase order form (section 17): no repeating rows in a Meta form, and live search needs an endpoint. Here it matters less, because the lines are the order's own: each is matched by its **number**, never by name. The name in the text is for the person's eyes; changing it changes nothing. A line number that is not on the order is a problem, not a guess.

What the form never trusts, and what is looked up again:

- The order is the one in the session; the form carries no order id, and an id inside an answer is ignored (tested).
- The order is read again, as this person, when the form is answered: the quantity per product is limited to what is **left now**, not what was left when the form opened. If the order changed in between (someone else received against it), the person is told and a fresh form opens; the items typed are not carried over, because they were figured against the old order.
- The storage location must be an active one of the order's warehouse, in a shop the person may act in. A warehouse with one location needs no choice; with several, one must be chosen; with none, the person is told to add one in the app.
- The permission to create goods receipts and the module are checked when the form is answered, and again at both approvals. Posting needs the same permission as creating, as in the app.
- Serial-numbered products are refused in the form (each unit needs its number: the Goods receipts page). A product that must have an expiry date (mandatory expiry tracking) is refused without one, with the exact way to write it. A product that tracks expiry optionally, with no date typed, gets the receipt date as its expiry date, which is what the existing supplier-bill path does; the draft summary shows an expiry date only when it differs from the receipt date.
- A second receive form in the same chat cancels the first, and an answer can be used once (the same machinery as the other forms).

Shared pieces: `GoodsReceiptWriteToolsService` gained `post_goods_receipt` (a confirmation-required tool with its own runner; the task executor and its permission re-check at approval are the existing ones), `draftReceiptFromForm` and `draftPostGoodsReceipt`; `tasks/task-documents.ts` maps the receipt task types to the goods receipt PDF and offers the follow-up button only while the receipt is still a draft; the menu has two new id types (`r:` an order picked to receive, `g:` a receipt to post), parsed strictly as UUIDs.

New setting `WHATSAPP_FLOW_RECEIVE_GOODS_ID`; `npm run whatsapp:flows` now creates four Flows, and `--check` verified all four against Meta's documented limits.

Not done, and known limits:

- Supplier bill intake and reconciliation (above).
- **Damaged quantities.** The goods receipt has no damaged field; damage is a separate module, so it is not on this form.
- Receiving without a purchase order from the form: the assistant's free-text path still exists, the form is order-based.
- Roughly 10 to 12 order lines fit the 400 characters the form opens with (names are cut to 30). Lines that do not fit are not lost: the confirmation says how many stay on the order for the next receipt.
- The matcher joins (order read, location lookup, task creation) are covered by tests with the database faked, including a round trip through the real session service storing the context as JSON. They have not been exercised against a real database, and the Flow JSON has not met Meta's validator or a phone. Meta setup remains the last step.

## 19. Phase 6 as built (2026-12-16): the sales order form, its PDF, and stock on the draft

**"Live stock", said plainly.** The plan asked for a sales order form with live stock. Meta's forms cannot look up stock while the person types: that needs an encrypted data endpoint, which these forms deliberately avoid. What is built instead: the stock of each line is read **when the draft is made** and shown in the chat draft, before Approve, with a warning when the order asks for more than the warehouse has (`10 × Sugar 50kg — ⚠️ only 8 in stock`). It is read again when a line's product is changed in the chat; a quantity change re-compares against the figure already read. A figure that cannot be read is left unsaid, never guessed. It is a note, not a blocker: an order may be taken ahead of stock, and a sales order does not move stock (the invoice or goods issue does). If a hard check at order time is wanted, that is a policy decision for you, not a technical one.

What a person experiences, once the fifth Flow is published and `WHATSAPP_FLOW_SALES_ORDER_ID` is set:

1. Menu, Sales Orders, **Create a sales order** opens a short form: the customer (a dropdown of the company's customers in the shops the person may act in, with "Other" and a box for one not listed), the items (one per line: `Rice 5kg, 10, 450`; the price is optional and defaults to the product's selling price), and optional remarks.
2. **Review order** returns the form. The chat shows the sales order draft with **Approve**, **Edit** and **Cancel**: lines matched to the company's products, the customer marked "on file" or "new: added when you approve", the stock note per line.
3. After **Approve**, the confirmation arrives, then the **PDF of the sales order**, made when it is sent, as that person, with their access checked then.
4. A wrong value lists every problem and opens the form again with the other answers kept, the items exactly as typed. If the Flow is not set up, the person may not create sales orders, the module is off, or there is no customer to pick and nowhere to add one, "Create a sales order" asks in chat as before.

**No warehouse field, on purpose.** In this system a customer belongs to one shop, and the order is raised in that shop (the sales order service refuses another). So the form has no warehouse to get wrong: the order goes to the chosen customer's warehouse. When the person has several warehouses, the dropdown shows which one each customer is in (`Kumar Stores · Shop floor`; titles are cut at 30 characters, so very long names lose the warehouse). A customer typed under "Other" is added to the person's own warehouse, or their only one; a person with several and no home warehouse is not offered "Other" (they pick from the list, or add the customer in the app).

What the form never trusts, and what is looked up again:

- The customer is read again by id when the form is answered: active, in a shop this person may act in, in their company. The name on the draft is the stored one, never what the form carried. A name typed next to a customer chosen from the list is ignored.
- A typed name is looked up (case-insensitively) in that warehouse first: an existing customer is used, not duplicated. Otherwise the draft adds one on approval, by the existing rule.
- A customer id the form did not offer is refused even if it exists.
- The permission to create sales orders and the module are checked again when the form is answered.
- Items go through the same strict, shared path as the purchase order form (`item-lines.ts`, the typed reading, the same drafting code), so the review, the chat edits ("3 qty 20") and the "not in your products" handling are identical. A sales order only sells products already in the warehouse's catalogue: a line that matches nothing is said, and is left out or fixed in the chat, never created as a new product.

New pieces: `sales-order.flow.ts`, `sales-order-answer.ts`, `sales-order-form.service.ts`, `sales-order-answer.handler.ts`; `ReadingDraftService.createFromReading` takes an optional `customerId` (so a known customer is "on file"), and annotates sales order lines with `inStock`; `tasks/task-documents.ts` maps `reading.so` and `sales.create_so` to the sales order PDF. Setting `WHATSAPP_FLOW_SALES_ORDER_ID`; `npm run whatsapp:flows` creates five Flows.

Not done, and known limits:

- A delivery date. The reading-draft path creates the order without one (the assistant's own `create_sales_order` tool accepts it); the form has no such field.
- Per-line discounts, tax overrides, payment terms: not on the form. The order takes the product's own prices and the customer's terms from the system.
- Only the first 199 customers (alphabetical) can be picked from the list; others are reached by typing the name under "Other", which finds an existing customer in the person's own warehouse. A customer in a different warehouse than the person's own cannot be reached that way. A company with many customers per shop will want the endpoint-powered search, a later step.
- The stock note is the warehouse's balance, not "available to promise": it does not subtract quantities promised on other open sales orders.
- Same open risks as sections 15 to 18: the Flow JSON has not met Meta's validator, phone behaviour is unverified, and the joins (customer lookup, drafting, stock read) are tested with the database faked, including a round trip through the real session service, not against a real database. Meta setup remains the last step.

## 20. Phase 7 as built (2026-12-16): confirm, invoice, payment status

**One step was missing from the plan, and is added.** A sales order made from WhatsApp is saved as a draft, and the invoice service refuses to invoice a draft. Without a way to confirm the order inside WhatsApp, "sales order, then invoice, all from WhatsApp" would have ended with "confirm it in the app". So Phase 7 starts with confirming.

What a person experiences:

1. **Confirm.** After a sales order is approved (section 19), the PDF arrives with a **Confirm order** button. It drafts the confirmation with its own **Approve**: confirming makes the order firm, holds its stock when the dispatch module is on (and is refused if stock is short), and may send the customer a copy if order emails or WhatsApp are enabled. The draft says so. A typed *confirm SO 42* or Sales Orders, **Confirm an order**, does the same from a list of drafts.
2. **Invoice a sales order.** After a confirmation, the order's PDF arrives with an **Invoice it** button. Also Invoices, **Invoice a sales order** (a list of confirmed orders with nothing invoiced), or *invoice SO 42*. The draft is the assistant's own invoice draft: the order's customer, lines, tax and total come from the order; the draft states that approving **issues** the invoice and may email the customer. A due date is not asked: the server takes it from the customer's payment terms.
3. **Invoice a customer directly.** Invoices, **Invoice a customer**, opens a short form (sixth Flow): customer, total, optional due date (`31/12/2026`) and remarks. This is an invoice for a total only, with **no lines and no GST breakup**, which is what the system itself makes when it is given neither lines nor an order. Invoicing goods properly goes through a sales order. The form's text says this.
4. **After Approve** the invoice is issued, its **PDF** follows the confirmation.
5. **Payment status (read only).** Invoices, **Payment status**, or typed: *payment status of invoice 42*, *has invoice 42 been paid?*, *invoice 42 payments*. The reply: the status, total, paid, credited and due, the due date with how many days overdue, and the latest five payments (date, amount, mode, reference, receipt number). Reversed receipts are left out. Several matching invoices are offered to pick from.

**Payments are not recorded from WhatsApp.** That stays in the app, as decided: recording money is the step a mistyped message must not be able to take.

What is looked up again, and what is never trusted:

- Every id on a button or list row (`c:`, `i:`, `s:`) is a UUID, parsed strictly, and the record is found again in the person's own shops. An order that stopped being ready (invoiced, cancelled, delivered on delivery notes) is said in a line, not drafted.
- The list of invoiceable orders applies the invoice service's own rules up front (confirmed, fulfilled or closed; no live invoice; no posted delivery note), and the service checks them again when the invoice is made, inside a transaction that locks the order.
- The customer in the invoice form is read again by id as an active customer of a shop the person may act in; the invoice goes to that customer's warehouse; an id the form did not offer is refused.
- Permissions and modules are checked at every step and again at Approve: confirming and invoicing need the same permissions as in the app (`shop:write`), reading a payment status needs read access to invoices and the module on.
- A typed number must be the **same number** (ignoring zeros and the prefix): "42" finds SO-00042 and never SO-00142. This is stricter than the lookups that only send a PDF, because here a loose match could start a write; the same tightening was applied to the receive-goods lookup.
- Retries are safe: confirming and invoicing run through the same idempotent task executor as every other approval; the invoice's key is derived from the task.

New pieces: `confirm_sales_order` tool (its own approval, same service call as the app's Confirm button); `InvoiceWriteToolsService.draftInvoiceFromForm` and customer names in the invoice draft; `SalesMenuService` (the list, the draft and the status read, in one place); `sales-request.ts` (typed requests); `invoice.flow.ts`, `invoice-answer.ts`, `invoice-form.service.ts`, `invoice-answer.handler.ts`; `tasks/task-documents.ts` now carries a **next step** per document (post a receipt, confirm an order, invoice it) with its own prompt, and maps invoices to their PDF. Setting `WHATSAPP_FLOW_INVOICE_ID`; `npm run whatsapp:flows` creates six Flows.

Not done, and known limits:

- **Invoices with product lines and GST for a customer without a sales order.** Needs a draft kind for it (an invoice from a typed list); today that path is: sales order, confirm, invoice.
- **Partial invoicing** of an order, and **orders delivered on delivery notes** (invoiced note by note): the list leaves those orders out and says so; do them in the app.
- **Credit limit, e-invoice (IRN) and e-way bill** are the invoice service's own: a refusal at Approve (a credit limit, for example) comes back as the executor's failure message.
- Sending the invoice to the customer is the system's existing automatic email, when enabled. WhatsApp delivery of the invoice to the customer is not built (the person gets the PDF; section 7 explains the 24-hour window and templates).
- Payment status shows the latest five payments, for one invoice. A customer-level statement ("what does Kumar owe?") is still the assistant's report.
- Same open risks as sections 15 to 19: the Flow JSON has not met Meta's validator, phone behaviour is unverified, and the joins (order list, customer lookup, status read) are tested with the database faked, not against a real database. Meta setup remains the last step.

## 21. Phase 8 as built (2026-12-16): transfer, write-off, count, returns

Five forms and one new approval step, all over drafts that already existed: nothing here changes stock, creates a document or touches the books until Approve, and the forms add no new way to write.

| Form | Menu | What the person gives | What Approve does |
|---|---|---|---|
| Stock transfer | Inventory, Transfer stock | from and to warehouse (dropdowns), items (`Rice 5kg, 20`), notes | Makes a **draft** transfer. A **Post transfer** button then drafts the posting, with its own Approve: only that moves the stock |
| Write off stock | Inventory, Write off stock | warehouse, product (name or code), quantity, reason (dropdown), remarks | **Posts at once**: stock goes down. The draft says so in capitals |
| Stock count | Inventory, Count stock | warehouse, items (`Rice 5kg, 42`; 0 is a real count), remarks | Makes the count and sends it to an approver; stock changes only after that. Photographing the count sheet still works as before |
| Customer return | Sales Orders, Customer return | customer, items, remarks | Makes the return, as the photo path does |
| Supplier return | Goods Receipt, Return to supplier | supplier, warehouse, items, remarks | Makes the return, as the photo path does |

**One new approval, for the same reason as posting a goods receipt (section 18).** A transfer made by the assistant or the form is a draft; the app posts it separately. After Approve, a **Post transfer** button drafts `post_stock_transfer` with its own Approve, which says plainly that posting moves the stock out of the source and into the destination now. It runs the app's own post (stock checks for both warehouses, serial numbers, idempotent by task). Typed requests for it are not added: the button is the way.

How each form is made safe:

- **Warehouses** are read again when the form is answered: active, in the company, and ones the person may act in; an id the form did not offer is refused. A customer return goes to the customer's own warehouse (a customer belongs to one shop), so it has no warehouse field.
- **Parties** (customer, supplier) are read again by id as active records of this person's shops or company. Only the stored name goes on a draft.
- **Products** are never guessed. The transfer and the write-off use the assistant's own drafts, which match a name or code exactly (or the only candidate) in the source warehouse; anything unclear is said in plain words with the candidates named ("Type the exact name or code: R1 Rice 5kg; R2 Rice 1kg"), and the form opens again with the items as typed. The transfer tool reports the first unclear line only, so several unclear lines are fixed one at a time. A transfer line without a quantity above zero is a problem, said by line number.
- **Count and returns** use the shared typed-reading path (as the purchase and sales order forms do): matched by the same code as a photo of the same list, reviewed and edited in the chat, and approved the same way. Anything those drafts ask (an approver for a count, the document a return is against) is asked in the chat, as it is for a photo.
- **Permissions and modules** are the assistant tools' own: `create_stock_transfer` (and `stock-transfers`), `write_off_stock`, the count and the two returns through their typed-draft tools (and the `warehouse` and `returns` modules). They are checked when the menu row is shown, when the form is opened, when it is answered, and at Approve.
- A second form of the same kind in the same chat cancels the first, and an answer can be used once (the shared session machinery, tested through round trips for all five).

Architecture: `list-document.ts` holds the three same-shaped forms (count, customer return, supplier return) as data, with one form service and one handler base class (three one-line subclasses, since the module registers one handler per form key); the transfer and the write-off have their own, because their drafts differ. `clarify.ts` turns the assistant tools' model-facing questions into lines for a person. `tasks/task-documents.ts` gained `followUpOfTask` for steps with no PDF (the transfer's Post button). New settings: `WHATSAPP_FLOW_STOCK_TRANSFER_ID`, `_WRITE_OFF_ID`, `_STOCK_COUNT_ID`, `_CUSTOMER_RETURN_ID`, `_SUPPLIER_RETURN_ID`. `npm run whatsapp:flows` now creates eleven Flows, all checked against Meta's documented limits.

Not done, and known limits:

- **One product per write-off**, as in the app: several are several forms.
- **A transfer cannot choose storage locations.** Serial numbers cannot be given on any of these forms: a count draft says a serial-tracked product is counted on the Stocktake page, and **I have not checked what the transfer does with a serial-numbered product** (the app's post accepts serial numbers; the form has no way to give them), so move those in the app until that is tested.
- **Returns over many lines or against a specific invoice or goods receipt** are completed in the chat after the form (the draft asks), not on the form.
- **Goods issue and material requests** are not on a form (the assistant's `create_goods_issue` remains available in chat).
- **No batch or expiry on a count or transfer line.**
- Same open risks as sections 15 to 20: the Flow JSON has not met Meta's validator, phone behaviour is unverified, and the joins (warehouse and party lookups, drafting) are tested with the database faked, including round trips through the real session service, not against a real database. Meta setup remains the last step.

## 22. Phase 9 as built (2026-12-16): reports, and a view of how the WhatsApp paths are doing

**Reports.** The Reports menu now has nine rows: snapshot, today, **yesterday**, this week, **this month**, **top sellers this month**, low stock, overdue, unpaid. Every row is answered from live data with no model call. Writing the test that proves that found two real defects, both fixed:

1. **The "Unpaid invoices" row sent the word `unpaid`, which no shortcut knows**, so tapping it went to the AI: slower, costing an AI call, and free to answer differently each time. It now sends `unpaid invoices`.
2. **A report tapped while a draft was waiting was treated as a reply to the draft** if it was one of the typed-question reports (sales this month, top sellers, and the existing Sales menu's top sellers). Only the fixed button reports were recognised as read-only, so the person got the task reminder instead of the report. Typed-question reports are now answered and the draft keeps waiting, as the fixed ones already did.

`menu-reports.spec.ts` keeps both from coming back: every Reports row, and every non-drafting `say` row in any menu, must be a question the shortcuts answer.

**A view of the new paths.** An administrator (the permission that guards the AI settings, `api:manage`) can see, for a period of 1 to 90 days (a week by default):

- **Forms:** per form, how many were opened and submitted, and how many were not finished (expired or cancelled; a form past its time that nobody answered counts as expired). This is where a form people abandon shows up.
- **Drafts:** per kind, how many were made, approved, failed, cancelled, still waiting.
- **What failed:** the most frequent reasons drafts failed and messages were not delivered, one line each, with phone numbers and long ids hidden, and the kind of message (text, buttons, lists, PDF documents, forms).

Two ways in: `GET /agent-platform/settings/whatsapp-activity?days=30`, and typing **whatsapp activity** (or `whatsapp activity 30 days`) in WhatsApp, which answers with a short summary and a "Needs a look" block. Counts only: no message text, no names, no payloads are read. Scoped to the caller's company and to WhatsApp conversations, and a person without the permission is told so rather than shown nothing.

**What is not built:** a **web page** for it (the endpoint returns the figures a page would draw); alerts when a form's completion rate drops or failures spike; per-person breakdowns (deliberately not: this is about the paths, not the people); cost per form (the AI usage figures that exist are per person and per model). I have not checked whether matching a typed list can call a model: the matcher has a "second look" for close names, so a form's cost is not assumed to be zero.

### Where the programme stands against section 12

Everything below is **built and tested in code, and none of it has been run against Meta, a phone or a real database**. That is the honest line between "implemented" and "works for a shop owner today".

| Definition of done | Status |
|---|---|
| Create a product | Built (Add Product form, Edit Product form) |
| Create a PO and get its PDF | Built (PO form; PDF after Approve) |
| Receive goods against it (draft, then post) | Built (receive form; Post to stock as a second approval) |
| Upload the supplier bill **and see discrepancies** | **Not built.** The photo-to-supplier-bill draft exists as before; matching it against the order and the receipt is not done (section 18) |
| Create a sales order | Built (form; stock shown on the draft) |
| Generate an invoice and get the PDF | Built (confirm, invoice from the order or direct, PDF after Approve) |
| Retrieve any earlier document | Built (menu, typed requests, PDF in chat) |
| Check stock and reports | Built (shortcuts, nine report rows) |
| Inventory: transfer, write-off, count, returns | Built (section 21) |
| Payments | App-only by decision; payment **status** is readable from WhatsApp |
| The exceptions in section 7 named in the product | Partly: the forms and drafts say what they do not do where it matters (an invoice is issued on Approve, a write-off posts at once); there is no single place that lists them to a user |

**What stands between this and a pilot, in order:**

1. **Meta setup** (the step you put last): publish the eleven Flows (`npm run whatsapp:flows`), set their ids, and try each form on a phone in draft mode (`WHATSAPP_FLOWS_MODE=draft`). Meta's validator may reject JSON that passed the documented-limits check, and real phones may lay a screen out differently from what the JSON suggests. Expect a round of fixes here.
2. **Run the joins against a real database** (an integration run with seeded data): every form's customer, supplier, warehouse, order and stock lookups are tested with the database faked.
3. **Supplier bill reconciliation**, the one definition-of-done item not built.
4. **Smaller known gaps**, each listed in its phase section: serial-numbered products on transfers, direct invoices with product lines and GST, per-line discount and tax on orders, and a delivery date on sales orders.

## 23. Fill in only what is missing (2026-12-17)

**The problem.** A draft read from a photo (or typed, or made by a form) often cannot be approved yet: a quantity was not on the paper, a product did not match, the customer is not named. Until now the person read a list of "Fix these" and typed corrections ("3 qty 20", "line 2 is Parle-G"). That works, but it is easy to miss one, and it is not what a phone is good at.

**What happens now.** Under every draft that cannot be approved, the buttons are **📝 Fill in**, ✏️ Edit and ❌ Cancel (Approve appears once nothing blocks it). Fill in opens a form with **only the missing details**, nothing that was already read or given:

| Missing | Field in the form |
|---|---|
| The customer or supplier | A list of your customers (of that warehouse) or suppliers; for a purchase order or sale, also "new" and a box for the name. A name read from the paper starts chosen when it is on file, or in the box when it is not |
| A choice for the whole draft (approver of a count, the invoice or receipt a return is against, a location, a reason) | A list of exactly the options the draft offers |
| A quantity, a count (0 allowed), a rate or price, a selling price, a new price | A number box labelled by line ("Line 3 rate"), with the product named under it |
| A product that matched nothing | A list: the close products, "Add as a new product" (only on a purchase order, and only for someone who may add products), "Leave it out" |
| A line that cannot go on (inactive, serial-numbered, a repeat of another line) | "Leave it out" or "Keep it" |
| What the reading was unsure of (a quantity, a rate, a name) | The same box, starting with what was read, to confirm or correct |

After **Save details**, the draft comes back with the changes, and **Approve** when nothing is missing. A product added as new then asks its selling price on the next round. More than the form holds (10 numbers, 3 names, 6 choices) is asked in rounds, and the form says how many come after.

**How it is safe and consistent.**

- One definition of "missing": `reading/missing-fields.ts` mirrors `draftBlockers`. A test fills every field on drafts of nine kinds and checks that nothing a field could fix is left. What no field can fix (nothing left on the list, a problem found against the records, a choice with nothing to choose from) is left to the summary, and Fill in says so instead of opening an empty form.
- The answers become **the same named edits** the typed corrections make, applied by `ReadingDraftService.edit` with its checks (a new product needs `product:write`; a party name is looked up as before). Nothing is approved by the form.
- The form remembers the draft and **its version**. An answer to a form sent before the draft changed (for example after a typed correction) changes nothing and a fresh form is sent; a task that was approved, cancelled or replaced is not touched; an answer is used once.
- Choices are checked against what the form offered: a customer or supplier id the form did not offer is refused, even if it exists. Hidden slots come back empty and are ignored.
- **Without the Flow set up**, Fill in answers with the same list as words to type ("Line 1 (Sugar): the quantity is missing. Type *1 qty <number>*").

**What Meta's documentation says, and what it does not.** A Flow's screen is fixed when it is published, so the form has a set of slots and shows each only when needed. Meta's component reference (read 2026-12-17) documents `visible`, `required`, `label` and `helper-text` of a TextInput as dynamic (`${data.…}`), and `visible`, `required` and `data-source` of a Dropdown. A Dropdown's **label is not documented as dynamic**, so each list is introduced by a text above it whose words are dynamic, and the list's own label is a plain "Choose". How a phone draws a screen where most slots are hidden has not been seen; that is part of the Meta setup step.

New setting `WHATSAPP_FLOW_FILL_DRAFT_ID`; `npm run whatsapp:flows` creates twelve Flows. The waiting-draft reminder in the chat also shows Fill in for a list draft that cannot be approved, instead of an Approve that would only be refused.

## 24. Tested end to end on a real database (2026-12-17)

**What this is, and is not.** A phone, Meta and the WhatsApp app cannot be reached from where this was built, so none of it has been seen on a phone. What was done instead is the strongest check short of that: `apps/api/test/whatsapp-owner-journey.e2e-spec.ts` runs the **real application against a real PostgreSQL with row-level security on** (a non-superuser database owner, as CI does), with a **fake phone** (`test/helpers/fake-phone.ts`) in place of Meta's API. What a person types or taps, and the form values they send back, go through the real webhook-level code (`handleInboundText`, `handleInboundFlow`), the real menu, forms, drafts, approvals, PDF rendering and background send queue. What comes out is captured exactly where Meta's API would be called, so each reply is what a phone would receive: text, buttons, list rows, a form with the data that fills it, and a PDF file (checked to begin with `%PDF`). Only Meta and the language model are stand-ins. Run it with `WA_TRANSCRIPT=/tmp/chat.txt` to get the conversation as a readable transcript.

What the journeys cover (all pass): saying hello and finding the way around; adding a product with its form; a purchase order from its form with its PDF; confirming it; receiving against it; posting the receipt to stock; a sales order from its form (with the stock note); confirming it; invoicing it with its PDF; the payment status; every Reports row; a draft with a missing quantity and a product that matches nothing, filled in from the Fill in form; a stale button; a question that is not a command; typed requests; a transfer with its posting, a write-off, a count and a customer return from the Inventory and Sales menus; an unreadable product name in a transfer; the activity view; and a clerk with limited access. At the end it asserts that the product exists, the PO is CONFIRMED, the receipt POSTED, the sales order CONFIRMED and the invoice ISSUED, and that the language model was used for exactly one thing: the question that was not a command.

**What real testing found, all fixed:**

1. **The cycle was broken.** A purchase order made from WhatsApp is a draft, and goods can only be received against a confirmed order, but nothing in WhatsApp could confirm one. Receiving said "create and confirm one first" and stopped. Now a **Confirm order** button follows a purchase order's PDF (a second approval, `confirm_purchase_order`, needing the app's own `purchase_order:approve`), a **Receive goods** button follows the confirmation, `confirm PO 42` is understood typed, and "Receive goods" with nothing to receive lists the draft orders to confirm instead of a dead end. This had never been exercised until a real run.
2. **Confirmations contradicted the buttons under them**: "Post it under Goods Receipts in the ERP", "confirm and fulfil it under Sales", "find it under Purchase Orders". They now say what to do next, in the chat.
3. **Fill in was offered when nothing could be filled in** (a count with no one to approve it). The button is now shown only when a form could help.
4. **Top sellers went to the AI** for anyone with more than one warehouse. It is now answered in code for the person's own warehouse, and says which.
5. Smaller: dates in drafts read "17 Dec 2026"; a product name that matches nothing says "check the spelling, or type its code"; the activity view had two raw internal names.

**Found and not changed, because it is your decision: a stock count cannot be done by a business with one user.** A count has to be approved by *someone else* (the app's rule), and the only person is the owner. The message now says so plainly ("add a colleague who can approve counts"), but a one-person shop has no way to count stock from WhatsApp. If you want an owner to be able to approve their own count, that is a policy change in the app, not a WhatsApp one.

**Still not tested:** how Meta's validator and a real phone treat the forms (the screen layout, the dropdowns, the Fill in form's hidden slots); real WhatsApp delivery and the 24-hour window; and anything with a real language model.
