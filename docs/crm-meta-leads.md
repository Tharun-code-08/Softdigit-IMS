# Leads from Facebook and Instagram forms

A company connects its Facebook Page. What somebody fills into a lead ad of that Page becomes a lead in the CRM,
with Facebook or Instagram as its source. Off by default: SoftDigit switches it on for a company in Control Center
("CRM setup"), together with "Lead forms".

## How it works

1. On **Lead forms**, somebody who looks after the whole company presses "Connect a Facebook Page" and signs in with
   Meta. The Pages they chose appear there.
2. For each Page they choose one lead form. It decides the shop and, when set, the campaign. No form: nothing is taken.
3. Meta calls `POST /api/v1/public/crm/meta/webhook` with the number of each new lead, signed with the app's secret.
   It is kept at once, and the lead itself is asked for a moment later with the Page's token.
4. When Meta refuses, the Page shows why. Signing in again tries the waiting leads once more.

A Page belongs to one company. Page tokens are stored encrypted and are not part of backups or any answer. An ad form
is never counted as permission to send offers.

## Server settings

| Setting | What it is |
|---|---|
| `META_APP_ID`, `WHATSAPP_APP_SECRET` | The same Meta app as for WhatsApp |
| `META_LEADS_CONFIG_ID` | A Facebook Login for Business configuration of that app (below) |
| `META_LEADS_VERIFY_TOKEN` | A word of your choice, also typed into the webhook settings of the app |

## In the Meta app dashboard

1. **Facebook Login for Business → Configurations**: new configuration, token type *System-user access token*, no
   expiry, assets *Pages*, permissions `leads_retrieval`, `pages_manage_metadata`, `pages_show_list`,
   `pages_read_engagement`, `pages_manage_ads`, `ads_management`. Its id is `META_LEADS_CONFIG_ID`.
2. **Webhooks → Page**: callback URL `https://<API host>/api/v1/public/crm/meta/webhook`, the verify token, and
   subscribe to the field `leadgen`.
3. To serve companies other than your own, the app needs Advanced Access for those permissions (Meta App Review).
   Before that, only people with a role on the app can connect, and only the Pages they manage.

With a system-user token, the Page has to be in a business portfolio other than the one that owns the app.

## Trying it

Meta's [Lead Ads Testing Tool](https://developers.facebook.com/tools/lead-ads-testing) sends a lead to a form of your
Page. Its made-up values are counted on the Page as a test and make no lead; fill the form with your own values
("Preview form") to see a lead arrive.

Meta can only call an address on the internet, so this cannot be tried on a computer at home.
