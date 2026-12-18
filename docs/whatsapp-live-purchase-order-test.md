# Trying the live purchase order form on a phone

The three-screen purchase order form is served live by the Flow endpoint. It is off until every step below is done, and only the
companies you name see it. Everyone else keeps the single-screen form. Run this on a test number first.

Needs: the endpoint and the form merged and deployed (pull requests #904 and #905), a phone whose number is linked to an ERP user of the
test company (it messages the platform number), and `WHATSAPP_ACCESS_TOKEN`, `WHATSAPP_PHONE_NUMBER_ID`, `WHATSAPP_PLATFORM_WABA_ID` and
`WHATSAPP_APP_SECRET` already set (the forms use them today).

Checked at Meta on 2026-12-18 (read-only, with the WhatsApp Business MCP server): the SoftDigit business is verified, its platform number is
registered on the Cloud API, the "Inventory Assistant" app is published, and the webhook and account subscription are set. So the number is
ready for the key in step 3. That server has no tools for Flows or the encryption key, so steps 3 and 4 use the scripts here.

## 1. Make the key

On your own computer, in a folder **outside** this repository:

```
npm run whatsapp:flow-key --workspace=api -- generate --out C:\keys\whatsapp-flow
```

It writes `private.pem`, `public.pem` and `private-key-setting.txt`, and prints no secret. Keep the private key out of chat, tickets and Git.

## 2. Give the server the private key

Put the one line from `private-key-setting.txt` (`WHATSAPP_FLOW_PRIVATE_KEY="..."`) into the server's `apps/api/.env`, and restart the API. Check the endpoint is on and guarded:

```
curl -s -o /dev/null -w "%{http_code}\n" -X POST https://<api host>/api/v1/agent-platform/whatsapp/flow-endpoint
```

`432` means it is on and refused an unsigned request, which is right. `503` means the key is not set (or the API was not restarted).

## 3. Give Meta the public key

```
npm run whatsapp:flow-key --workspace=api -- upload --public C:\keys\whatsapp-flow\public.pem
npm run whatsapp:flow-key --workspace=api -- status
```

`status` should say `Signature: VALID`. If it says `MISMATCH`, upload the key again. Do this again if the number is ever registered again.

## 4. Put the form at Meta

Set `WHATSAPP_FLOW_ENDPOINT_URL=https://<api host>/api/v1/agent-platform/whatsapp/flow-endpoint` where you run the script, then:

```
npm run whatsapp:flows --workspace=api
```

It creates the draft Flow `softdigit_purchase_order_v2`, prints its id (`WHATSAPP_FLOW_PURCHASE_ORDER_V2_ID=...`), and prints anything Meta's own validator finds wrong. **This is the first time Meta reads the form.** Three things are the likeliest to need a change, so read Meta's messages for them first:

- ~~The items screen routes back to itself in `routing_model`.~~ Meta refused this on 2026-12-18 ("Loop detected"). The routing model is now forward-only, and "add another item" is the endpoint answering the items screen with the items screen again. Meta then reported no problems. The phone test (step 6) is where it shows whether Meta accepts that at run time.
- The date picker's starting value and the format it sends back.
- A `data_exchange` button inside the form's field group.

Send me Meta's exact words for any error and the fix is quick. Do not publish until it says there are no problems.

## 5. Switch it on for one company, in draft

On the server, in `apps/api/.env`:

```
WHATSAPP_FLOW_PURCHASE_ORDER_V2_ID=<the id from step 4>
WHATSAPP_FLOW_PURCHASE_ORDER_V2_COMPANY_IDS=<your test company id>
WHATSAPP_FLOW_PURCHASE_ORDER_V2_MODE=draft
```

Restart the API. `..._V2_MODE=draft` opens the form's unpublished version, so nothing is public yet. It is this form's own switch: the other forms are not affected (`WHATSAPP_FLOWS_MODE` is the one that applies to every form; leave it alone). On the production server the forms are already limited to one company (`WHATSAPP_FLOWS_COMPANY_IDS`); name that same company here.

## 6. Try it on the phone

From the test number: menu, Purchase Orders, Create a PO. Then check each of these:

- The form opens on the order screen with your supplier list, "Other (type the name)", your warehouse chosen, today's date and Net 30. Nothing is red.
- Next opens the items screen. Products below their minimum are listed first, and it says how many.
- Add an item with the quantity only: the rate is the product's usual price and the GST is the product's. The screen shows "Added …" and the order so far.
- Choose "Search products first" with part of a name: the list narrows.
- Add the same product again: it becomes one line with the quantity added. Add a few different ones.
- **The one thing only a phone can settle:** add a first item, then a second, then Review. "Add another item" is the endpoint answering the items screen with the items screen again (the routing model has no self-route, as Meta forbids loops). If the second add shows an error or the form stops, send me the screen and the `Flow endpoint:` log lines. Also check that the fields are empty (not holding the first item) on the second pass.
- Type nonsense (quantity 0, an empty product): you get a message on the same screen, and nothing is added.
- Review shows every line, the Subtotal, GST and Total. Create order closes the form, and the chat shows the usual draft with Approve, Edit and Cancel, with the payment terms you picked.
- Approve: the purchase order exists on the website with the supplier, warehouse, date, terms and each line's GST.
- Close the form halfway and open the menu again: it starts fresh. Open it twice: only the newest works.

## 7. Go live, or go back

Live: `npm run whatsapp:flows --workspace=api -- --publish`, then remove `WHATSAPP_FLOW_PURCHASE_ORDER_V2_MODE=draft` and restart.

Back (at any time, nothing else changes): remove `WHATSAPP_FLOW_PURCHASE_ORDER_V2_COMPANY_IDS` (or the id) and restart. The menu opens the single-screen form again. Orders already drafted or approved are not touched.

## If something goes wrong

Send: Meta's validation text (step 4), the lines of `pm2 logs retail-ims-prod` that start with `Flow endpoint:`, and what you saw on the phone, screen by screen.
