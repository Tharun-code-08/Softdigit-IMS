# WhatsApp for customers: each workspace's own number

Workspaces on Pro and Plus connect their own WhatsApp Business number in
**Settings → WhatsApp → WhatsApp for customers**, then choose which documents go to
customers automatically (sales invoices, payment receipts, sales orders, quotations).
Messages are sent from the shop's number, through Meta's official WhatsApp Business
Platform (Cloud API). Meta bills the shop's own WhatsApp account for each message; the
app does not cap or count them.

This is the legal route: Softdigit is a Meta **Tech Provider** and each shop connects
through Meta's **Embedded Signup** window. No unofficial WhatsApp Web libraries are used.

## Slices

1. Connect the number and choose documents (this change). Nothing is sent yet.
2. Message templates in each shop's account, and sending the PDF when a chosen document is created.
3. Delivery ticks (sent, delivered, read), customer consent switch, STOP replies, resend.

## One-time Meta setup (Softdigit)

Use the same Meta app that already runs the WhatsApp AI assistant.

1. **Business verification** of Softdigit in Meta Business Manager (Security Centre).
2. In the app dashboard: **App Review → Permissions**: request *Advanced access* for
   `whatsapp_business_management` and `whatsapp_business_messaging` (screencast of the
   connect flow and a document send; written use case: "shops send invoices and receipts
   to their own customers from their own number").
3. **Become a Tech Provider** (WhatsApp → Partner solutions / Tech Provider onboarding).
4. **Facebook Login for Business → Configurations → Create**: choose *WhatsApp Embedded
   Signup*, the permissions above, and token type *System user access token* (never
   expires). Copy the configuration id.
5. **Allowed domains** for the JavaScript SDK: `app.softdigitconsulting.com` (and the
   other app hostnames). Valid OAuth redirect URIs are not needed (the code flow uses a popup).
6. **Webhooks**: the app's WhatsApp webhook is already
   `https://api.…/api/v1/agent-platform/whatsapp/webhook`; keep the `messages` field
   subscribed. Each connected shop's account is subscribed to the app automatically, so
   their events arrive there too; the assistant ignores them (they are not for the
   platform number).
7. To let shops keep using the WhatsApp Business app on the same number, Embedded Signup's
   *coexistence* option must be available for the app (check Meta's current list of
   supported countries).

## Server settings

| Setting | Value |
| --- | --- |
| `META_APP_ID` | The Meta app's id (digits). |
| `WHATSAPP_APP_SECRET` | Already set for the assistant's webhook; the same app's secret. |
| `WHATSAPP_EMBEDDED_SIGNUP_CONFIG_ID` | The configuration id from step 4. |
| `WHATSAPP_BUSINESS_GRAPH_URL` | Optional; default `https://graph.facebook.com/v23.0`. |
| `WHATSAPP_DEFAULT_SENDER_PHONE_NUMBER_ID` | Optional; the default sender (below). |

The settings card stays hidden until the first three are set.

## The default sender

Set `WHATSAPP_DEFAULT_SENDER_PHONE_NUMBER_ID` to the phone number id of a number one
workspace has connected, and workspaces with no number of their own send documents from it.
The same plan rules apply, and each workspace still chooses which documents go automatically.

- Customers see that number's name; every message names the shop.
- Meta bills that number's WhatsApp account, and its messaging limit is shared by every
  workspace that uses it.
- Its token is read from the owning workspace's row, so that workspace cannot disconnect it
  or connect another number while the setting names it.
- Delivery reports are matched to the workspace that sent the message. A **STOP** or **START**
  reply applies to every workspace that sent to that person from this number.

## What happens on connect

1. The browser opens Meta's window (Facebook JavaScript SDK, `FB.login` with the
   configuration id) and receives a one-time code plus the chosen business account and
   number ids.
2. The server exchanges the code for the business's token, asks Meta (`debug_token`)
   whether the token is for this app and really manages that business account, and checks
   the number belongs to it. A number connected to another workspace, or the platform's own
   number, is refused.
3. The server subscribes the app to the business account and, for a number that moved to
   the Cloud API, registers it with a random two-step PIN.
4. The token and PIN are stored encrypted (`SMTP_CREDENTIALS_KEY`, same key ring as SMTP
   passwords). The browser never receives them.

## After a document is sent

- Meta reports each message's progress (sent, delivered, read, failed) to the same webhook,
  on the shop's number. The document's **Messages** tab (or the WhatsApp card on sales orders
  and quotations) shows it, with a **Send again** button.
- A customer who replies **STOP** to the shop's number gets no more WhatsApp messages from that
  shop, and is told so; **START** turns them back on. The shop can also switch it per customer
  on the customer's page ("Documents on WhatsApp").
- Messages to the platform's own number still go to the assistant; messages to a shop's number
  never do.
