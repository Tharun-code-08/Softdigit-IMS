# Email through Amazon SES

The product's own mail goes from `no-reply@softdigitconsulting.com` through Amazon SES in Mumbai (`ap-south-1`). Replies go to the `office@softdigitconsulting.com` inbox, which stays on Zoho.

## What goes from no-reply

| Mail | Sender |
|---|---|
| Password reset, welcome, billing and renewal notices, platform alerts, backup delivery | `no-reply@softdigitconsulting.com` |
| Team invitation from a workspace with no sender of its own | `"<Company> via Softdigit" <no-reply@…>`, replies go to the person who invited |
| Team invitation from a workspace with a verified sender | That workspace's sender |
| Quotes, invoices, reminders and other documents | The workspace's own sender (required) |

The code is provider-neutral: it speaks SMTP, so moving to another provider is a change to `apps/api/.env` only.

## Settings (`apps/api/.env`)

```
SMTP_HOST=email-smtp.ap-south-1.amazonaws.com
SMTP_PORT=587
SMTP_SECURE=false
SMTP_USER=<SES SMTP username>
SMTP_PASS=<SES SMTP password>
MAIL_FROM=no-reply@softdigitconsulting.com
MAIL_REPLY_TO=office@softdigitconsulting.com
```

`SMTP_USER` and `SMTP_PASS` are the "SMTP credentials" from the SES console. They are not an email address and not the IAM secret key. Because the username is not an address, `MAIL_FROM` is required: production refuses to start without it.

## One-time setup

### 1. Verify the domain in SES

SES console, region **Asia Pacific (Mumbai)** > Identities > Create identity.

- Identity type: Domain, `softdigitconsulting.com`
- Use a custom MAIL FROM domain: `bounce.softdigitconsulting.com`
- DKIM: Easy DKIM, RSA 2048

### 2. DNS records (Cloudflare, every record "DNS only", not proxied)

| Type | Name | Value | Why |
|---|---|---|---|
| CNAME x3 | `<token>._domainkey` | `<token>.dkim.amazonses.com` (copy the three from SES) | Signs mail as the domain (DKIM) |
| MX | `bounce` | `10 feedback-smtp.ap-south-1.amazonses.com` | Bounce handling |
| TXT | `bounce` | `v=spf1 include:amazonses.com ~all` | SPF for SES mail |
| TXT | `@` | `v=spf1 include:zoho.in ~all` | SPF for the Zoho inboxes |
| TXT | `_dmarc` | `v=DMARC1; p=none; rua=mailto:office@softdigitconsulting.com` | Reports on who sends as the domain |

Also confirm Zoho's own DKIM record exists (Zoho Admin > Email Authentication), so mail written from the Zoho inboxes keeps passing.

After about two weeks of clean DMARC reports, change `p=none` to `p=quarantine`.

Check from a terminal:

```powershell
Resolve-DnsName -Type TXT _dmarc.softdigitconsulting.com
```

```powershell
Resolve-DnsName -Type MX bounce.softdigitconsulting.com
```

SES shows the identity as **Verified** once the DKIM records are found.

### 3. Leave the sandbox

A new SES account can only send to addresses verified in SES, 200 a day. SES console > Account dashboard > Request production access.

- Mail type: Transactional
- Website: `https://softdigitconsulting.com`
- Use case, for example:

  > SoftdigitIMS is an inventory and accounting web app for small businesses. We send only transactional email to our own registered users: password resets, team invitations, sign-up and billing notices, and system alerts. We send no marketing or bulk mail and never use bought lists. Recipients are users who created an account or were invited by a colleague. Bounces and complaints are handled by the SES account-level suppression list, and we review them through SES event notifications. Expected volume is under 1,000 emails a day.

Approval usually takes about a day.

### 4. Turn on the suppression list

SES console > Configuration > Suppression list > Account-level settings: enable for **Bounces and complaints**. SES then stops sending to addresses that bounced or complained, which protects the account's standing.

### 5. Create the sending credentials

SES console > SMTP settings > Create SMTP credentials. This creates an IAM user that can only send mail. The password is shown once; store it in the password manager.

### 6. Put the settings on the server

Back up `apps/api/.env`, set the values from "Settings" above, restart the API, and check the log line `SMTP ready (email-smtp.ap-south-1.amazonaws.com:587…)`. To go back, restore the backup and restart.

## Checking a setup

```
cd apps/api
npm run verify:smtp -- --send you@example.com
```

Before production access is granted, `you@example.com` must be verified in SES (Identities > Create identity > Email address).

In the received mail (Gmail: ⋮ > Show original) check:

- From is `no-reply@softdigitconsulting.com`, Reply-To is `office@softdigitconsulting.com`
- SPF: PASS, DKIM: PASS with `softdigitconsulting.com`, DMARC: PASS

SES test addresses that never hurt the account's standing: `success@simulator.amazonses.com`, `bounce@simulator.amazonses.com`, `complaint@simulator.amazonses.com`.

## Limits worth knowing

- A message, with attachments, can be at most 40 MB.
- Cost is about $0.10 per 1,000 emails plus $0.12 per GB of attachments.
- SES reviews an account when bounces pass 5% or complaints pass 0.1%, and can pause sending above 10% and 0.5%.
