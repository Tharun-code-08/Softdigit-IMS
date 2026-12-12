# WhatsApp flow and website tracking: plan

Written 2026-12-12 from the test chats of that day; approved the same day ("Build all three"), with two additions: anything can be created through chat, and voice notes should work.

## What the test showed

| Seen on WhatsApp / web | Why |
|---|---|
| A photo of a product list got "What is this document?" with six rows, three "coming soon", and no product list | Production runs the old document menu. The list rows (order list, product list) are on `deploy` (#831) but not released. The menu still asks first instead of reading first. |
| "Product's need to add" right after the photo was answered as if there was no photo ("tell me the product code…") | A text after a photo is a new question. It is not tied to the photo waiting for a type. |
| Approve / Cancel buttons under replies that are not drafts, then "Approve what? I haven't drafted anything yet" | Buttons are added whenever the reply contains the word draft, approve or cancel. |
| "Your previous question is still being answered" after tapping a button | A second message during a turn is refused instead of waiting its turn. |
| Robotic snapshot, help and daily messages; `*name*` asterisks; "Look up via list_invoices" | Fixed in PR #836 (open). |
| The website's AI history shows no WhatsApp chat | Built in #831 (read-only WhatsApp chats in the history, drafts approved on the web), not released. |

## Decisions (the user's, 2026-12-12)

- On the website each person sees **their own** WhatsApp chats only.
- From the website a person can read a WhatsApp chat, approve or edit its draft, **and reply into WhatsApp** (Meta allows free text only within 24 hours of the person's last message; after that the web says so and offers to continue in a web chat).

## PR 1: conversation basics (with #836)

1. Approve / Cancel buttons only when a draft is really waiting, with its number. A cancel or a plain answer gets no buttons.
2. A message sent while a turn runs waits and is answered after it (in order), not refused. A tapped button that repeats the running question is dropped.
3. Short greeting and help: one line plus a WhatsApp list ("Check stock", "Today's sales", "Money due", "Send a photo of a bill or list", "Draft an order"). The long text stays behind "Help".
4. After an approval: what was made, its number, and a link to open it on the website.
5. Land #836 (daily messages in our own words inside 24 h, low stock alerts that deliver, no tool names, no stray asterisks).

## PR 2: one photo flow (read first, ask second)

1. Every photo from staff goes to the reading engine first; the document menu only appears when the reading cannot tell what the paper is.
2. The reply says what it saw and offers the likely actions as buttons: "A product list with 20 items, 18 new. **Add products** / **Make a PO** / Something else". A bill offers record bill / receive goods; a count sheet offers stock count.
3. One menu for "Something else", built from what is supported today (#833: sales order, quotation, returns, delivery note, supplier bill, stock count, opening stock, price change, visiting card, payment receipt). No "coming soon" rows.
4. A text within 10 minutes after a photo that is still waiting is read as its instruction ("product's need to add" → add products from that photo).
5. Customer numbers keep today's rule: payment receipts only.

## PR 3: tracking on the website

1. AI history: WhatsApp chats in the list with a WhatsApp badge (built, #831), plus a filter: All / Web / WhatsApp.
2. Inside a WhatsApp chat: the photos, the buttons tapped (shown as the person's own lines), the drafts with their state (waiting, approved, cancelled, expired), and links to the records made.
3. Reply box on a WhatsApp chat: sends to the phone while Meta's 24 hours are open, saved in the same chat; when closed, the box says so and offers "Continue in a new web chat".
4. Scheduled messages (daily summary, low stock, payment reminders) appear in the chat as the assistant's lines, marked as scheduled, with whether they were delivered or failed.
5. The chat updates while open (new WhatsApp messages appear without a reload).
6. Each person sees only their own chats; records the assistant made stay visible to the company through the normal pages and the audit log.

## Additions (approved 2026-12-12)

- **Create anything from chat.** Chat already had tools for a PO, a sales order, an invoice, goods receipt/issue, transfers, write-offs, payments, one product, suppliers and customers. Three new tools cover what could only be made from a photo: quotation, customer return, delivery note (sales); supplier return, supplier bill (purchase); several products at once, stock count, opening stock, price change (stock). The typed or spoken list is kept as a reading with no photo and drafted by the same code, so review, `edit_draft` and approval are the same. Payments that move money still need the app (step-up), never WhatsApp.
- **Voice notes.** Heard by an OpenAI-compatible speech-to-text service (`SPEECH_TO_TEXT_API_KEY`, off until set), charged to the person's AI allowance, said back in one line ("🎤 I heard: …"), then answered as typed text. A spoken "approve" never approves: the person taps the button. Choosing the service and putting its key on the server is a production step for the user.
- Still not reachable from chat (product decision, mostly Accounting, which stays in Accounting): credit notes, journal entries, material requests, RFQs, landed cost, units, categories, warehouses.

## Who builds what

- PR 1 (conversation basics, product codes, daily wording) is #836, built in the original session.
- Voice, records from words and website tracking are in `feat/whatsapp-voice-web`, built from `origin/deploy` and rebased after #836.
- Read-first photos touch the intake engine (#836's files): done after #836 merges, or inside it.

## Release

`deploy` already holds #830-#834 (allowance, photo reading, WhatsApp chats in web history, more note types) with migrations, none released. These PRs build on them, so the release is the `deploy` tip after PR 3, done the usual way (pre-flight, rehearsal of the migrations on a copy, backup, deploy, checks) and asked first. Nothing older than `c9eab803`'s fixes may be released.

## Tests

- Unit: button rule, waiting queue, photo type guess to actions, text-after-photo, reply window.
- End to end against a real database: a photo of a product list becomes products with one tap; a text after a photo; a web reply inside and outside 24 hours (Meta stubbed); a person cannot open another person's WhatsApp chat.
- A real phone test by the user after release, with a short script.
