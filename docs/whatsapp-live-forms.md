# WhatsApp live forms: purchase order, goods issue, supplier return

Three forms are served live by the Flow endpoint: the form is built on the server one screen at a time, and the finished form becomes the
same draft the chat makes (the same review, chat edits and Approve). Each is off until it is switched on, per company, with its own settings.
The key and the endpoint are the same for all three (see `whatsapp-live-purchase-order-test.md`, steps 1 to 3).

| Form | Menu | Settings (start of the name) | Flow key |
| --- | --- | --- | --- |
| Purchase order | Purchase Orders, Create a PO | `WHATSAPP_FLOW_PURCHASE_ORDER_V2` | `purchase_order_v2` |
| Goods issue | Inventory, Issue stock | `WHATSAPP_FLOW_GOODS_ISSUE_V2` | `goods_issue_v2` |
| Supplier return | Goods Receipt, Return to supplier | `WHATSAPP_FLOW_SUPPLIER_RETURN_V2` | `supplier_return_v2` |

Each has three settings: `<name>_ID` (the Flow's id at Meta), `<name>_COMPANY_IDS` (comma-separated company ids; empty means nobody) and
`<name>_MODE=draft` (opens the unpublished version, to try it on a phone, for this form only). The form is offered only when the id is set, the
endpoint has its key (`WHATSAPP_FLOW_PRIVATE_KEY`) and the company is named. Otherwise the menu row carries on as before (for Return to
supplier the single-screen form; for Issue stock the chat).

## What each form does

- **Goods issue.** Store, issue type (Usage first, as on the web; Usage fills its reason with the date and time, Others needs a reason), then items one
  at a time in the product's own unit, with what is on hand shown (a warning, not a block: posting checks again). Serial-numbered products are
  turned away with a pointer to the app. The draft posts the issue, and so lowers the stock, only when it is approved in the chat.
- **Supplier return.** Posted goods receipt (newest first), reason (Damaged, Wrong item, Expired, Excess), a remark, then the receipt's lines one
  at a time. What can still go back is what was received less what every earlier return that still holds goods took, as the API counts it.
  One reason covers the whole return (the chat's draft has one; the web asks per line). Serial-numbered lines are not listed.
- The customer return, stock count, stock transfer, write-off and sales order forms are unchanged.

## Items are a chain of screens

Meta lets a screen route only forward: a route to the screen itself, or back, is refused ("Loop detected"), and a phone that is given a next
screen the routing model does not list raises `invalid-screen-transition`. So "add another item" is not the server showing the items screen
again. Each form has item screens ITEMS, ITEMS_2 … ITEMS_12 (`flows/item-chain.ts`); adding an item goes on to the next one, "review" goes to the
review, and the last item screen only goes to the review. A form therefore holds at most 12 items; the rest go in a second one. A product is
chosen from the list (the first 199 of the store; low-stock first on the purchase order) or typed by code or name, which finds any product.
Only a problem (a missing quantity, say) shows the same screen again, which Meta documents as a refresh for validation.

The server logs what a phone says was wrong with an answer (`Flow client error: <error> on screen <screen>: <message>`, a warning in the API log).
Look there first if a form stops on someone's phone.

**A Flow that is published cannot be updated** (Meta's error codes: clone it and publish the clone). A change to a form in use is a new Flow:

```
npm run whatsapp:flows --workspace=api -- --only purchase_order_v2,goods_issue_v2,supplier_return_v2 --new
```

Set each printed id as the form's `_ID` setting with `_MODE=draft`, try it on a phone (two different items, then Create draft), then publish it:
with the new id set, `--only <key> --publish` uploads the same JSON to that draft and publishes it. Then remove `_MODE`.

## Putting the two new forms at Meta

Never run the whole catalogue against production for this: uploading new JSON returns a published Flow to Draft, which would touch the forms
in use. Name the forms:

```
npm run whatsapp:flows --workspace=api -- --only goods_issue_v2,supplier_return_v2
```

(with `WHATSAPP_FLOW_ENDPOINT_URL` set, as for the purchase order form).

**One change is not behind a switch:** the Inventory menu has a new **Issue stock** row, shown to everyone who may issue stock. Until the live form is on for the company it opens the chat assistant ("I want to issue stock from a store"), which can already draft a goods issue. It creates each as a draft, prints Meta's validation, and prints the
`WHATSAPP_FLOW_..._V2_ID=` line to set. `--check --only <keys>` checks the JSON against Meta's documented limits with no network.

Then, per form: set `_ID`, `_COMPANY_IDS` and `_MODE=draft`, restart the API, and try it on a phone (open it from the menu; add two items to see
"add another" work; review; Create draft; Approve only if you want the real document). What to check on the phone, beyond the obvious screens:

- **Goods issue:** after Create draft, the draft opens with the purpose already chosen (not asked again), the quantities are in the product's own unit, and it is not blocked. This is the first time a typed goods issue reading is made from a form, so look closely.
- **Supplier return:** the draft shows the receipt and the reason already chosen. Approve one only if you want the real return, then check it on the Returns page with the right lines.
- **Both:** add a second item and see the same screen come back with the first one listed.

To go live: `--only <key> --publish`, then remove `_MODE`.
To go back at any time: remove `_COMPANY_IDS` (or the id) and restart; nothing already drafted is touched.
